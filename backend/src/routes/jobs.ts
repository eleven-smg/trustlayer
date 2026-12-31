import { Hono } from 'hono';
import type { Context } from 'hono';
import type { ChainJob, CreateJobChainInput, TxResult } from '../chain.js';
import { Store, type JobRow, type JobTxHashes, type ReceiptRow } from '../db.js';
import {
  applyBps,
  hexToBytes,
  isHex32,
  MAX_CHALLENGE_WINDOW_SEC,
  MIN_CHALLENGE_WINDOW_SEC,
  nowSec,
  policyReason,
  type JobState,
} from '../domain.js';
import { AppError } from '../errors.js';
import {
  buildEscrowReceiptRow,
  buildReceiptBody,
  receiptHash as computeReceiptHash,
  sha256Hex,
  signReceipt,
  verifyReceipt,
  verifyReceiptJson,
  type EscrowReceiptAction,
  type SignedReceipt,
} from '../receipts.js';
import type { Config, SignerRole } from '../config.js';
import { toCsv } from '../csv.js';
import { I128_MAX, parseAddress, parseContractAddress } from '../policy.js';

/** Minimal chain surface used by the job orchestration routes. */
export interface JobsChain {
  readonly network?: string;
  readonly escrowId?: string;
  readonly policyId?: string;
  publicKey(role: SignerRole): string;
  getJobCount(): Promise<number>;
  createJob(input: CreateJobChainInput): Promise<TxResult>;
  fund(jobId: number): Promise<TxResult>;
  deliver(jobId: number, deliveryHash: Uint8Array, receiptHash: Uint8Array): Promise<TxResult>;
  approve(jobId: number): Promise<TxResult>;
  autoRelease(jobId: number): Promise<TxResult>;
  dispute(jobId: number, reasonHash: Uint8Array): Promise<TxResult>;
  resolve(jobId: number, buyerRefundBps: number): Promise<TxResult>;
  cancel(jobId: number): Promise<TxResult>;
  expire(jobId: number): Promise<TxResult>;
  /** Optional policy dry-run (present on SorobanChain; older fakes may omit it). */
  checkSpend?(agent: string, seller: string, amount: bigint): Promise<{ code: number; ledger: number }>;
  /** Optional on-chain job snapshot for verification (present on SorobanChain; older fakes may omit it). */
  getJob?(jobId: number): Promise<ChainJob | null>;
}

export interface JobsRouterDeps {
  chain: JobsChain;
  store: Store;
  config: Config;
}

export const RECEIPT_CSV_HEADERS = [
  'id',
  'kind',
  'jobId',
  'payer',
  'payee',
  'amount',
  'token',
  'payloadHash',
  'receiptHash',
  'txHash',
  'verified',
  'createdAt',
  'canonical',
] as const;

export function receiptsToCsv(receipts: readonly ReceiptRow[]): string {
  const rows: unknown[][] = [[...RECEIPT_CSV_HEADERS]];
  for (const r of receipts) {
    rows.push([
      r.id,
      r.kind,
      r.jobId ?? '',
      r.payer,
      r.payee,
      r.amount,
      r.token,
      r.payloadHash ?? '',
      r.receiptHash,
      r.txHash ?? '',
      r.verified ? 'true' : 'false',
      r.createdAt,
      r.canonical ?? '',
    ]);
  }
  return toCsv(rows);
}

function errorResponse(c: Context, err: unknown) {
  const status = err instanceof AppError ? err.status : 500;
  const message = err instanceof Error ? err.message : String(err);
  const payload = {
    success: false as const,
    error: message,
    ...(err instanceof AppError ? { code: err.code, details: err.details } : {}),
  };
  if (status === 400) return c.json(payload, 400);
  if (status === 404) return c.json(payload, 404);
  if (status === 409) return c.json(payload, 409);
  if (status === 422) return c.json(payload, 422);
  if (status === 502) return c.json(payload, 502);
  if (status === 503) return c.json(payload, 503);
  if (status === 504) return c.json(payload, 504);
  return c.json(payload, 500);
}

function parseJobId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function resolveCreatedJobId(chain: JobsChain, result: TxResult): Promise<number> {
  const raw = result.result;
  if (typeof raw === 'bigint') return Number(raw);
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw) && Number(raw) > 0) return Number(raw);
  return chain.getJobCount();
}

interface LifecyclePatch {
  fundedAt?: number;
  deliveredAt?: number;
  resolvedAt?: number;
  deliveryHash?: string | null;
  receiptHash?: string | null;
  disputeReasonHash?: string | null;
  disputeReason?: string | null;
  buyerRefundBps?: number;
  buyerRefund?: string | null;
  sellerPayout?: string | null;
}

interface ReceiptExtra {
  payloadHash?: string | null;
  onChainReceiptHash?: string | null;
  signedReceipt?: SignedReceipt | null;
  createdAt?: number;
}

function finalizeLifecycle(
  store: Store,
  job: JobRow,
  action: EscrowReceiptAction,
  txKey: keyof JobTxHashes,
  txHash: string,
  nextState: JobState,
  patch: LifecyclePatch = {},
  receiptExtra: ReceiptExtra = {},
): JobRow {
  const at = nowSec();
  job.tx[txKey] = txHash;
  job.state = nextState;
  job.updatedAt = at;
  if (patch.fundedAt !== undefined) job.fundedAt = patch.fundedAt;
  if (patch.deliveredAt !== undefined) job.deliveredAt = patch.deliveredAt;
  if (patch.resolvedAt !== undefined) job.resolvedAt = patch.resolvedAt;
  if (patch.deliveryHash !== undefined) job.deliveryHash = patch.deliveryHash;
  if (patch.receiptHash !== undefined) job.receiptHash = patch.receiptHash;
  if (patch.disputeReasonHash !== undefined) job.disputeReasonHash = patch.disputeReasonHash;
  if (patch.disputeReason !== undefined) job.disputeReason = patch.disputeReason;
  if (patch.buyerRefundBps !== undefined) job.buyerRefundBps = patch.buyerRefundBps;
  if (patch.buyerRefund !== undefined) job.buyerRefund = patch.buyerRefund;
  if (patch.sellerPayout !== undefined) job.sellerPayout = patch.sellerPayout;
  store.upsertJob(job);

  const row = buildEscrowReceiptRow({
    jobId: job.id,
    action,
    txHash,
    buyer: job.buyer,
    seller: job.seller,
    amount: job.amount,
    token: job.token,
    payloadHash: receiptExtra.payloadHash ?? null,
    onChainReceiptHash: receiptExtra.onChainReceiptHash ?? null,
    signedReceipt: receiptExtra.signedReceipt ?? null,
    createdAt: receiptExtra.createdAt ?? at,
  });
  store.addReceipt(row);
  return job;
}

function actionResponse(job: JobRow, result: TxResult) {
  return {
    success: true as const,
    jobId: job.id,
    hash: result.hash,
    txHash: result.hash,
    ledger: result.ledger,
    state: job.state,
  };
}

export function createJobsRouter(deps: JobsRouterDeps): Hono {
  const { chain, store, config } = deps;
  const router = new Hono();

  // Health check
  router.get('/', (c) => {
    return c.json({
      status: 'ok',
      network: chain.network ?? config.network,
      escrowId: chain.escrowId ?? config.escrowId,
      policyId: chain.policyId ?? config.policyId,
      token: config.token?.name,
    });
  });

  // Create job
  router.post('/jobs', async (c) => {
    try {
      const input = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

      const buyer = parseAddress(
        input.buyer !== undefined && input.buyer !== null && input.buyer !== '' ? input.buyer : chain.publicKey('buyer'),
        'buyer',
      );
      const seller = parseAddress(
        input.seller !== undefined && input.seller !== null && input.seller !== '' ? input.seller : chain.publicKey('seller'),
        'seller',
      );
      const arbiter = parseAddress(
        input.arbiter !== undefined && input.arbiter !== null && input.arbiter !== '' ? input.arbiter : chain.publicKey('arbiter'),
        'arbiter',
      );
      const rawToken = typeof input.token === 'string' && input.token ? input.token : config.token.contractId;
      if (!rawToken) {
        return c.json({ success: false, error: 'token contract id is required.' }, 400);
      }
      const token = parseContractAddress(rawToken, 'token');

      if (input.amount === undefined || input.amount === null || input.amount === '') {
        return c.json({ success: false, error: 'amount is required (integer base units).' }, 400);
      }
      let amount: bigint;
      try {
        const rawAmount = input.amount;
        if (typeof rawAmount !== 'string' && typeof rawAmount !== 'number' && typeof rawAmount !== 'bigint') {
          throw new Error('bad type');
        }
        if (typeof rawAmount === 'number' && !Number.isSafeInteger(rawAmount)) {
          throw new Error('bad type');
        }
        amount = BigInt(rawAmount);
      } catch {
        return c.json({ success: false, error: 'amount must be an integer in base units.' }, 400);
      }
      if (amount <= 0n) {
        return c.json({ success: false, error: 'amount must be greater than zero.' }, 400);
      }
      if (amount > I128_MAX) {
        return c.json(
          { success: false, code: 'INVALID_AMOUNT', error: 'amount is outside the signed 128-bit integer range.' },
          400,
        );
      }

      const now = nowSec();
      const deadline =
        input.deadline === undefined ? now + config.defaults.deadlineSec : Math.floor(Number(input.deadline));
      if (!Number.isFinite(deadline) || deadline <= now) {
        return c.json({ success: false, error: 'deadline must be a unix timestamp in the future.' }, 400);
      }
      if (!Number.isSafeInteger(deadline)) {
        return c.json({ success: false, error: 'deadline is too large (must fit a safe integer unix timestamp).' }, 400);
      }

      const challengeWindow =
        input.challengeWindow === undefined
          ? config.defaults.challengeWindowSec
          : Math.floor(Number(input.challengeWindow));
      if (!Number.isFinite(challengeWindow) || challengeWindow < MIN_CHALLENGE_WINDOW_SEC || challengeWindow > MAX_CHALLENGE_WINDOW_SEC) {
        return c.json(
          {
            success: false,
            error: `challengeWindow must be between ${MIN_CHALLENGE_WINDOW_SEC} and ${MAX_CHALLENGE_WINDOW_SEC} seconds.`,
          },
          400,
        );
      }

      let specHash: string;
      if (input.specHash !== undefined) {
        if (!isHex32(input.specHash)) {
          return c.json({ success: false, error: 'specHash must be 64 hex chars.' }, 400);
        }
        specHash = input.specHash.toLowerCase();
      } else {
        specHash = sha256Hex(typeof input.spec === 'string' ? input.spec : '');
      }

      const result = await chain.createJob({
        buyer,
        seller,
        token,
        amount,
        deadline,
        challengeWindow,
        arbiter,
        specHash: hexToBytes(specHash),
      });
      const jobId = await resolveCreatedJobId(chain, result);
      const createdAt = nowSec();
      const job: JobRow = {
        id: jobId,
        buyer,
        seller,
        token,
        amount: amount.toString(),
        deadline,
        challengeWindow,
        arbiter,
        specHash,
        spec: typeof input.spec === 'string' ? input.spec : null,
        state: 'Created',
        createdAt,
        fundedAt: 0,
        deliveredAt: 0,
        resolvedAt: 0,
        deliveryHash: null,
        receiptHash: null,
        disputeReasonHash: null,
        disputeReason: null,
        buyerRefundBps: 0,
        buyerRefund: null,
        sellerPayout: null,
        tx: { create: result.hash },
        label: null,
        seeded: false,
        updatedAt: createdAt,
      };
      store.upsertJob(job);
      store.addReceipt(
        buildEscrowReceiptRow({
          jobId: job.id,
          action: 'create',
          txHash: result.hash,
          buyer: job.buyer,
          seller: job.seller,
          amount: job.amount,
          token: job.token,
          createdAt,
        }),
      );

      return c.json({
        success: true,
        jobId: job.id,
        id: job.id,
        hash: result.hash,
        txHash: result.hash,
        ledger: result.ledger,
        job,
      });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // List jobs
  router.get('/jobs', (c) => {
    const jobs = store.listJobs();
    return c.json({ success: true, jobs });
  });

  // Receipts ledger (all, or filtered by ?kind=escrow|x402)
  router.get('/receipts', (c) => {
    const kindRaw = c.req.query('kind');
    if (kindRaw !== undefined && kindRaw !== 'escrow' && kindRaw !== 'x402') {
      return c.json({ success: false, error: 'kind must be "escrow" or "x402".' }, 400);
    }
    const receipts = store.listReceipts(kindRaw);
    return c.json({ success: true, receipts });
  });

  // Receipts ledger CSV export
  router.get('/receipts.csv', (c) => {
    const kindRaw = c.req.query('kind');
    if (kindRaw !== undefined && kindRaw !== 'escrow' && kindRaw !== 'x402') {
      return c.json({ success: false, error: 'kind must be "escrow" or "x402".' }, 400);
    }
    const csv = receiptsToCsv(store.listReceipts(kindRaw));
    return c.body(csv, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="trustlayer-receipts.csv"',
    });
  });

  // Get job
  router.get('/jobs/:id', (c) => {
    const id = parseJobId(c.req.param('id'));
    if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ success: false, error: 'Job not found' }, 404);
    }
    return c.json({ success: true, job });
  });

  // Fund job
  router.post('/jobs/:id/fund', async (c) => {
    try {
      const id = parseJobId(c.req.param('id'));
      if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
      const job = store.getJob(id);
      if (!job) return c.json({ success: false, error: 'Job not found' }, 404);

      // Validate local state/deadline before the policy preflight so a paused
      // policy can never mask an already-funded or expired job.
      if (job.state !== 'Created') {
        return c.json(
          {
            success: false,
            code: 'INVALID_STATE',
            error: 'The job is not in a state that allows funding.',
            details: { state: job.state },
          },
          409,
        );
      }
      if (nowSec() > job.deadline) {
        return c.json(
          {
            success: false,
            code: 'DEADLINE_PASSED',
            error: 'The delivery deadline has passed; the job can no longer be funded.',
            details: { deadline: job.deadline },
          },
          422,
        );
      }

      // Policy preflight: reject before touching escrow when the on-chain
      // policy says no. Code 0 = allowed, code 1 = NoPolicy (preserve legacy
      // behaviour for agents without a policy). This is a backend preflight:
      // the v0.2 escrow fund() hook is not wired to the policy contract (see
      // README limitations), so it is fail-closed at the API boundary.
      if (config.policyId && typeof chain.checkSpend === 'function') {
        const preflight = await chain.checkSpend(job.buyer, job.seller, BigInt(job.amount));
        if (preflight.code !== 0 && preflight.code !== 1) {
          const info = policyReason(preflight.code);
          return c.json(
            {
              success: false,
              code: 'POLICY_REJECTED',
              error: info.reason,
              details: {
                contract: 'policy',
                policyCode: preflight.code,
                policyError: info.name,
                reason: info.reason,
                agent: job.buyer,
                seller: job.seller,
                amount: job.amount.toString(),
              },
            },
            422,
          );
        }
      }

      const result = await chain.fund(job.id);
      const at = nowSec();
      finalizeLifecycle(store, job, 'fund', 'fund', result.hash, 'Funded', { fundedAt: at }, { createdAt: at });
      return c.json(actionResponse(job, result));
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Deliver job: either `payload` (server hashes + seller signs a receipt) or explicit 32-byte hex hashes
  router.post('/jobs/:id/deliver', async (c) => {
    try {
      const id = parseJobId(c.req.param('id'));
      if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
      const job = store.getJob(id);
      if (!job) return c.json({ success: false, error: 'Job not found' }, 404);

      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      let payload: string | null = null;
      let deliveryHashHex: string;
      let receiptHashHex: string;
      let signedReceipt: SignedReceipt | null = null;

      if (typeof body.payload === 'string') {
        payload = body.payload;
        deliveryHashHex = sha256Hex(payload);
        const bodyFields = buildReceiptBody({
          network: config.network,
          jobId: job.id,
          buyer: job.buyer,
          seller: job.seller,
          amount: job.amount,
          token: job.token,
          specHash: job.specHash,
          deliveryHash: deliveryHashHex,
        });
        signedReceipt = signReceipt(bodyFields, config.signers.seller);
        receiptHashHex = computeReceiptHash(bodyFields);
      } else {
        if (!isHex32(body.deliveryHash)) {
          return c.json({ success: false, error: 'deliveryHash must be 64 hex chars (or send payload).' }, 400);
        }
        if (!isHex32(body.receiptHash)) {
          return c.json({ success: false, error: 'receiptHash must be 64 hex chars (or send payload).' }, 400);
        }
        deliveryHashHex = body.deliveryHash.toLowerCase();
        receiptHashHex = body.receiptHash.toLowerCase();
      }

      const result = await chain.deliver(job.id, hexToBytes(deliveryHashHex), hexToBytes(receiptHashHex));
      const deliveredAt = nowSec();
      finalizeLifecycle(
        store,
        job,
        'deliver',
        'deliver',
        result.hash,
        'Delivered',
        { deliveredAt, deliveryHash: deliveryHashHex, receiptHash: receiptHashHex },
        {
          payloadHash: deliveryHashHex,
          onChainReceiptHash: receiptHashHex,
          signedReceipt,
          createdAt: deliveredAt,
        },
      );
      if (payload !== null && signedReceipt) {
        const receiptRecord: Record<string, unknown> = { ...signedReceipt };
        store.saveDeliverable({
          jobId: job.id,
          payload,
          payloadFormat: 'text',
          deliveryHash: deliveryHashHex,
          receipt: receiptRecord,
          verifiedPayloadHash: true,
          createdAt: deliveredAt,
        });
      }
      return c.json({
        ...actionResponse(job, result),
        deliveryHash: deliveryHashHex,
        receiptHash: receiptHashHex,
        receipt: signedReceipt,
        receiptHashStored: receiptHashHex,
      });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Approve job
  router.post('/jobs/:id/approve', async (c) => {
    try {
      const id = parseJobId(c.req.param('id'));
      if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
      const job = store.getJob(id);
      if (!job) return c.json({ success: false, error: 'Job not found' }, 404);

      const result = await chain.approve(job.id);
      const at = nowSec();
      finalizeLifecycle(
        store,
        job,
        'approve',
        'approve',
        result.hash,
        'Released',
        { resolvedAt: at, buyerRefundBps: 0, buyerRefund: '0', sellerPayout: job.amount },
        { createdAt: at },
      );
      return c.json(actionResponse(job, result));
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Auto-release job
  router.post('/jobs/:id/auto-release', async (c) => {
    try {
      const id = parseJobId(c.req.param('id'));
      if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
      const job = store.getJob(id);
      if (!job) return c.json({ success: false, error: 'Job not found' }, 404);

      const result = await chain.autoRelease(job.id);
      const at = nowSec();
      finalizeLifecycle(
        store,
        job,
        'autoRelease',
        'autoRelease',
        result.hash,
        'Released',
        { resolvedAt: at, buyerRefundBps: 0, buyerRefund: '0', sellerPayout: job.amount },
        { createdAt: at },
      );
      return c.json(actionResponse(job, result));
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Dispute job
  router.post('/jobs/:id/dispute', async (c) => {
    try {
      const id = parseJobId(c.req.param('id'));
      if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
      const job = store.getJob(id);
      if (!job) return c.json({ success: false, error: 'Job not found' }, 404);

      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      let reasonHashHex: string;
      let reasonText: string | null = null;
      if (isHex32(body.reasonHash)) {
        reasonHashHex = body.reasonHash.toLowerCase();
      } else if (typeof body.reason === 'string' && body.reason.length > 0) {
        reasonText = body.reason;
        reasonHashHex = sha256Hex(body.reason);
      } else {
        return c.json({ success: false, error: 'reasonHash (64 hex) or reason string is required.' }, 400);
      }

      const result = await chain.dispute(job.id, hexToBytes(reasonHashHex));
      const at = nowSec();
      finalizeLifecycle(
        store,
        job,
        'dispute',
        'dispute',
        result.hash,
        'Disputed',
        { disputeReasonHash: reasonHashHex, disputeReason: reasonText },
        { createdAt: at },
      );
      return c.json({ ...actionResponse(job, result), disputeReasonHash: reasonHashHex });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Resolve job
  router.post('/jobs/:id/resolve', async (c) => {
    try {
      const id = parseJobId(c.req.param('id'));
      if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
      const job = store.getJob(id);
      if (!job) return c.json({ success: false, error: 'Job not found' }, 404);

      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      if (body.buyerRefundBps === undefined || body.buyerRefundBps === null || body.buyerRefundBps === '') {
        return c.json({ success: false, error: 'buyerRefundBps is required (integer 0..10000).' }, 400);
      }
      if (typeof body.buyerRefundBps !== 'number' && typeof body.buyerRefundBps !== 'string') {
        return c.json({ success: false, error: 'buyerRefundBps must be an integer between 0 and 10000.' }, 400);
      }
      const bps = Number(body.buyerRefundBps);
      if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
        return c.json({ success: false, error: 'buyerRefundBps must be an integer between 0 and 10000.' }, 400);
      }

      const result = await chain.resolve(job.id, bps);
      const at = nowSec();
      const refund = applyBps(BigInt(job.amount), bps);
      const sellerPayout = BigInt(job.amount) - refund;
      const nextState: JobState = bps === 10000 ? 'Refunded' : bps === 0 ? 'Released' : 'Resolved';
      finalizeLifecycle(
        store,
        job,
        'resolve',
        'resolve',
        result.hash,
        nextState,
        {
          resolvedAt: at,
          buyerRefundBps: bps,
          buyerRefund: refund.toString(),
          sellerPayout: sellerPayout.toString(),
        },
        { createdAt: at },
      );
      return c.json({
        ...actionResponse(job, result),
        buyerRefundBps: bps,
        buyerRefund: refund.toString(),
        sellerPayout: sellerPayout.toString(),
      });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Cancel job
  router.post('/jobs/:id/cancel', async (c) => {
    try {
      const id = parseJobId(c.req.param('id'));
      if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
      const job = store.getJob(id);
      if (!job) return c.json({ success: false, error: 'Job not found' }, 404);

      const result = await chain.cancel(job.id);
      const at = nowSec();
      finalizeLifecycle(store, job, 'cancel', 'cancel', result.hash, 'Cancelled', { resolvedAt: at }, { createdAt: at });
      return c.json(actionResponse(job, result));
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Expire job
  router.post('/jobs/:id/expire', async (c) => {
    try {
      const id = parseJobId(c.req.param('id'));
      if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
      const job = store.getJob(id);
      if (!job) return c.json({ success: false, error: 'Job not found' }, 404);

      const result = await chain.expire(job.id);
      const at = nowSec();
      finalizeLifecycle(
        store,
        job,
        'expire',
        'expire',
        result.hash,
        'Refunded',
        { resolvedAt: at, buyerRefundBps: 10000, buyerRefund: job.amount, sellerPayout: '0' },
        { createdAt: at },
      );
      return c.json(actionResponse(job, result));
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Timeline endpoint (indexed on-chain events for this job)
  router.get('/jobs/:id/timeline', (c) => {
    const id = parseJobId(c.req.param('id'));
    if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ success: false, error: 'Job not found' }, 404);
    }
    const events = store.listJobEvents(id);
    return c.json({
      success: true,
      jobId: id,
      events,
      timeline: events.map((e) => ({
        kind: e.kind,
        contractId: e.contractId,
        ledger: e.ledger,
        txHash: e.txHash,
        at: e.at,
        data: e.data,
      })),
    });
  });

  // Receipts ledger rows for a job
  router.get('/jobs/:id/receipts', (c) => {
    const id = parseJobId(c.req.param('id'));
    if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
    const job = store.getJob(id);
    if (!job) return c.json({ success: false, error: 'Job not found' }, 404);
    return c.json({ success: true, jobId: id, receipts: store.listReceiptsForJob(id) });
  });

  // CSV export endpoint (RFC 4180)
  router.get('/jobs/:id/receipts.csv', (c) => {
    const id = parseJobId(c.req.param('id'));
    if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ success: false, error: 'Job not found' }, 404);
    }
    const csvContent = receiptsToCsv(store.listReceiptsForJob(id));
    return c.body(csvContent, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="job-${id}-receipts.csv"`,
    });
  });

  // Deliverable payload + signed receipt saved off-chain at delivery time
  router.get('/jobs/:id/deliverable', (c) => {
    const id = parseJobId(c.req.param('id'));
    if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
    const job = store.getJob(id);
    if (!job) return c.json({ success: false, error: 'Job not found' }, 404);
    const deliverable = store.getDeliverable(id);
    if (!deliverable) {
      return c.json({ success: false, code: 'NO_DELIVERABLE', error: 'No deliverable recorded for this job yet.' }, 404);
    }
    return c.json({ success: true, jobId: id, deliverable });
  });

  // Live on-chain job snapshot (Soroban RPC get_job)
  router.get('/jobs/:id/onchain', async (c) => {
    try {
      const id = parseJobId(c.req.param('id'));
      if (id === null) return c.json({ success: false, error: 'Invalid job id' }, 400);
      if (!chain.getJob) {
        return c.json(
          { success: false, code: 'NOT_SUPPORTED', error: 'On-chain job reads are not supported by this chain adapter.' },
          503,
        );
      }
      const onChain = await chain.getJob(id);
      return c.json({
        success: true,
        jobId: id,
        onChain: onChain ? { ...onChain, amount: onChain.amount.toString() } : null,
      });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  /**
   * Delivery verifier. Accepts a raw payload, a delivery hash, and a receipt
   * (object or JSON string). When a job id is available it fetches the
   * on-chain job and runs the granular hash/signature/binding checks.
   */
  router.post('/verify', async (c) => {
    try {
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

      const hasReceipt = body.receipt !== undefined && body.receipt !== null && body.receipt !== '';
      const hasReceiptJson = typeof body.receiptJson === 'string' && body.receiptJson.trim() !== '';
      if (!hasReceipt && !hasReceiptJson) {
        return c.json({ success: false, error: 'receipt or receiptJson is required.' }, 400);
      }

      const payload = typeof body.payload === 'string' ? body.payload : undefined;
      const providedDeliveryHash =
        typeof body.deliveryHash === 'string' && body.deliveryHash.trim() !== ''
          ? body.deliveryHash.trim().toLowerCase()
          : null;
      if (providedDeliveryHash && !isHex32(providedDeliveryHash)) {
        return c.json({ success: false, error: 'deliveryHash must be 64 hex characters.' }, 400);
      }

      let receiptObject: unknown = hasReceipt ? body.receipt : undefined;
      if (!hasReceipt && hasReceiptJson) {
        try {
          receiptObject = JSON.parse(body.receiptJson as string);
        } catch {
          receiptObject = null;
        }
      }

      const bodyJobId =
        typeof body.jobId === 'number' && Number.isSafeInteger(body.jobId) && body.jobId > 0
          ? body.jobId
          : typeof body.jobId === 'string' && /^\d+$/.test(body.jobId) && Number(body.jobId) > 0
            ? Number(body.jobId)
            : null;
      const receiptJobId =
        receiptObject && typeof receiptObject === 'object' && !Array.isArray(receiptObject) &&
        Number.isSafeInteger((receiptObject as Record<string, unknown>).job_id)
          ? Number((receiptObject as Record<string, unknown>).job_id)
          : null;
      const jobId = bodyJobId ?? receiptJobId;

      let onChain: (Omit<ChainJob, 'amount'> & { amount: string }) | null = null;
      let onChainError: string | null = null;
      if (jobId && chain.getJob) {
        try {
          const snapshot = await chain.getJob(jobId);
          if (snapshot) onChain = { ...snapshot, amount: snapshot.amount.toString() };
          else onChainError = `Job #${jobId} was not found on-chain.`;
        } catch (err) {
          onChainError = err instanceof Error ? err.message : String(err);
        }
      } else if (jobId && !chain.getJob) {
        onChainError = 'On-chain job reads are not supported by this chain adapter.';
      }

      const jobContext = onChain
        ? {
            buyer: onChain.buyer,
            seller: onChain.seller,
            amount: onChain.amount,
            token: onChain.token,
            specHash: onChain.specHash,
            deliveryHash: onChain.deliveryHash,
            receiptHash: onChain.receiptHash,
            deliveredAt: onChain.deliveredAt > 0 ? onChain.deliveredAt : null,
          }
        : undefined;
      const verifyOpts = { payload, job: jobContext };
      const result = hasReceiptJson && !hasReceipt
        ? verifyReceiptJson(body.receiptJson as string, verifyOpts)
        : verifyReceipt(receiptObject, verifyOpts);

      const receipt = result.receipt;
      let providedDeliveryHashMatch: boolean | null = null;
      if (providedDeliveryHash) {
        providedDeliveryHashMatch = receipt !== null && receipt.delivery_hash.toLowerCase() === providedDeliveryHash;
      }
      const errors = [...result.errors];
      if (providedDeliveryHashMatch === false) {
        errors.push('Provided delivery hash does not match receipt.delivery_hash.');
      }
      if (jobId && !onChain && !onChainError) {
        errors.push('On-chain job context was not available.');
      } else if (jobId && onChainError) {
        errors.push(onChainError);
      }
      const onChainChecked = Boolean(onChain);
      const valid =
        result.valid &&
        (providedDeliveryHashMatch === null || providedDeliveryHashMatch) &&
        (jobId ? onChainChecked : false);

      const computedPayloadHash = payload !== undefined ? sha256Hex(Buffer.from(payload, 'utf8')) : null;

      return c.json({
        success: true,
        valid,
        jobId: jobId ?? null,
        checks: {
          ...result.checks,
          providedDeliveryHashMatch,
          onChainJobFound: jobId ? onChainChecked : null,
        },
        errors,
        canonical: result.canonical,
        computedPayloadHash,
        computedReceiptHash: result.checks.computedReceiptHash || null,
        receipt,
        onChain,
        onChainError,
        onChainChecked,
      });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  return router;
}
