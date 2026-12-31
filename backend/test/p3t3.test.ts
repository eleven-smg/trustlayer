import { describe, it, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { Keypair } from '@stellar/stellar-sdk';

import { csvEscape, csvRow, toCsv, parseCsv } from '../src/csv.js';
import { Store } from '../src/db.js';
import { indexOnce, startIndexer, INDEXER_CURSOR_KEY, type IndexerChain, type IndexerChainEvent } from '../src/indexer.js';
import {
  buildEscrowReceiptRow,
  buildReceiptBody,
  receiptHash as computeReceiptHash,
  sha256Hex,
  signReceipt,
  verifyReceipt,
  verifyReceiptJson,
} from '../src/receipts.js';
import { createJobsRouter, RECEIPT_CSV_HEADERS, receiptsToCsv, type JobsChain } from '../src/routes/jobs.js';
import { loadConfig, type Config } from '../src/config.js';
import type { CreateJobChainInput, TxResult } from '../src/chain.js';

const ESCROW = 'CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML';
const POLICY = 'CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5';
const OTHER = 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC';

describe('RFC 4180 CSV', () => {
  it('leaves plain fields untouched', () => {
    assert.equal(csvEscape('hello'), 'hello');
    assert.equal(csvEscape(42), '42');
    assert.equal(csvEscape(null), '');
    assert.equal(csvEscape(undefined), '');
  });

  it('quotes fields containing commas', () => {
    assert.equal(csvEscape('a,b'), '"a,b"');
    assert.equal(csvRow(['x', 'a,b', 'y']), 'x,"a,b",y');
  });

  it('doubles every embedded double quote', () => {
    assert.equal(csvEscape('he said "hi"'), '"he said ""hi"""');
    assert.equal(csvEscape('""'), '""""""');
  });

  it('quotes fields containing LF and CRLF', () => {
    assert.equal(csvEscape('line1\nline2'), '"line1\nline2"');
    assert.equal(csvEscape('line1\r\nline2'), '"line1\r\nline2"');
  });

  it('emits CRLF records with trailing CRLF', () => {
    const csv = toCsv([
      ['id', 'note'],
      [1, 'plain'],
      [2, 'a,"b"\nc'],
    ]);
    assert.equal(csv, 'id,note\r\n1,plain\r\n2,"a,""b""\nc"\r\n');
  });

  it('round-trips nasty cells through parseCsv', () => {
    const rows = [
      ['id', 'kind', 'note'],
      ['r1', 'escrow', 'comma, here'],
      ['r2', 'escrow', 'quote " and ""two""'],
      ['r3', 'escrow', 'multi\nline\r\nfield'],
      ['r4', 'escrow', ''],
    ];
    const parsed = parseCsv(toCsv(rows));
    assert.deepEqual(parsed, rows);
  });

  it('returns empty string for no rows', () => {
    assert.equal(toCsv([]), '');
  });
});

describe('Store job event dedupe', () => {
  it('dedupes by (tx_hash, kind, job_id) including NULL job ids', () => {
    const store = new Store(':memory:');
    try {
      const base = {
        contractId: ESCROW,
        kind: 'JobCreated',
        ledger: 5,
        txHash: 'tx1',
        at: 100,
        data: { a: 1 },
      };
      assert.equal(store.addJobEvent({ ...base, jobId: 1 }), true);
      assert.equal(store.addJobEvent({ ...base, jobId: 1 }), false);
      assert.equal(store.addJobEvent({ ...base, jobId: null }), true);
      assert.equal(store.addJobEvent({ ...base, jobId: null }), false);
      assert.equal(store.addJobEvent({ ...base, kind: 'JobFunded', jobId: 1 }), true);
      assert.equal(store.listJobEvents().length, 3);
    } finally {
      store.close();
    }
  });
});

function makeEvent(overrides: Partial<IndexerChainEvent> = {}): IndexerChainEvent {
  return {
    contractId: ESCROW,
    kind: 'JobCreated',
    jobId: 7,
    ledger: 990,
    txHash: 'a'.repeat(64),
    at: 1700000000,
    data: { amount: '10000' },
    ...overrides,
  };
}

class FakeIndexerChain implements IndexerChain {
  calls: Array<{ cursor?: string | null; startLedger?: number; limit?: number }> = [];
  responses: Array<{ events: IndexerChainEvent[]; cursor: string | null; latestLedger: number }> = [];
  latestLedger = 1000;
  failures = 0;

  async health(): Promise<{ latestLedger: number }> {
    return { latestLedger: this.latestLedger };
  }

  async getEvents(opts: { cursor?: string | null; startLedger?: number; limit?: number }) {
    this.calls.push(opts);
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error('rpc down');
    }
    const next = this.responses.shift();
    if (!next) return { events: [], cursor: opts.cursor ?? null, latestLedger: this.latestLedger };
    return next;
  }
}

describe('Event indexer', () => {
  it('first run starts from a recent ledger window, filters contracts, and persists the cursor', async () => {
    const store = new Store(':memory:');
    const chain = new FakeIndexerChain();
    const events: IndexerChainEvent[] = [
      makeEvent({ txHash: 't1', jobId: 7 }),
      makeEvent({ txHash: 't2', jobId: null, kind: 'PolicySet', contractId: POLICY }),
      makeEvent({ txHash: 't3', jobId: 8, contractId: OTHER }),
    ];
    chain.responses.push({ events, cursor: 'cur-1', latestLedger: 1000 });
    try {
      const res = await indexOnce(chain, store, ESCROW, POLICY, { limit: 50 });
      assert.equal(chain.calls.length, 1);
      assert.equal(chain.calls[0].cursor, null);
      assert.equal(chain.calls[0].startLedger, 950);
      assert.equal(chain.calls[0].limit, 50);
      assert.equal(res.inserted, 2);
      assert.equal(res.skipped, 1);
      assert.equal(res.cursor, 'cur-1');
      assert.equal(store.getMeta(INDEXER_CURSOR_KEY), 'cur-1');
      const stored = store.listJobEvents();
      assert.equal(stored.length, 2);
      assert.deepEqual(
        stored.map((e) => [e.txHash, e.jobId, e.contractId]),
        [
          ['t1', 7, ESCROW],
          ['t2', null, POLICY],
        ],
      );
    } finally {
      store.close();
    }
  });

  it('uses the persisted cursor on the next run and ignores duplicates', async () => {
    const store = new Store(':memory:');
    const chain = new FakeIndexerChain();
    const ev1 = makeEvent({ txHash: 't1', jobId: 7 });
    const ev2 = makeEvent({ txHash: 't2', jobId: 7, kind: 'JobFunded' });
    chain.responses.push({ events: [ev1], cursor: 'cur-1', latestLedger: 1000 });
    chain.responses.push({ events: [ev1, ev2], cursor: 'cur-2', latestLedger: 1001 });
    try {
      await indexOnce(chain, store, ESCROW, POLICY);
      const second = await indexOnce(chain, store, ESCROW, POLICY);
      assert.equal(chain.calls[1].cursor, 'cur-1');
      assert.equal(chain.calls[1].startLedger, undefined);
      assert.equal(second.inserted, 1);
      assert.equal(second.skipped, 1);
      assert.equal(store.getMeta(INDEXER_CURSOR_KEY), 'cur-2');
      assert.equal(store.listJobEvents().length, 2);
    } finally {
      store.close();
    }
  });

  it('persists the cursor across a full Store close/reopen on a file database', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tl-indexer-'));
    const dbPath = path.join(dir, 'test.db');
    try {
      const first = new Store(dbPath);
      const chain1 = new FakeIndexerChain();
      chain1.responses.push({ events: [makeEvent({ txHash: 't1' })], cursor: 'cur-file-1', latestLedger: 1000 });
      await indexOnce(chain1, first, ESCROW, POLICY);
      assert.equal(first.getMeta(INDEXER_CURSOR_KEY), 'cur-file-1');
      first.close();

      const second = new Store(dbPath);
      const chain2 = new FakeIndexerChain();
      await indexOnce(chain2, second, ESCROW, POLICY);
      assert.equal(chain2.calls[0].cursor, 'cur-file-1');
      assert.equal(chain2.calls[0].startLedger, undefined);
      assert.equal(second.listJobEvents().length, 1);
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('startIndexer polls on an interval, survives errors, and stops cleanly', async () => {
    const store = new Store(':memory:');
    const chain = new FakeIndexerChain();
    chain.failures = 1;
    chain.responses.push({
      events: [makeEvent({ txHash: 'poll-1', jobId: 9 })],
      cursor: 'cur-poll',
      latestLedger: 1100,
    });
    const originalError = console.error;
    const logged: string[] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    };
    try {
      const handle = startIndexer(chain, store, ESCROW, POLICY, { intervalMs: 15 });
      await new Promise((r) => setTimeout(r, 70));
      handle.stop();
      const callsAtStop = chain.calls.length;
      assert.ok(callsAtStop >= 2, `expected at least 2 polls, got ${callsAtStop}`);
      assert.ok(logged.some((l) => l.includes('[indexer] poll failed')));
      assert.equal(store.getMeta(INDEXER_CURSOR_KEY), 'cur-poll');
      assert.equal(store.listJobEvents().length, 1);
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(chain.calls.length, callsAtStop, 'no polls after stop()');
    } finally {
      console.error = originalError;
      store.close();
    }
  });
});

describe('Escrow receipt ledger rows', () => {
  it('builds a deterministic receipt row for a lifecycle action with tx hash', () => {
    const row = buildEscrowReceiptRow({
      jobId: 3,
      action: 'fund',
      txHash: 'f'.repeat(64),
      buyer: 'GBUYER',
      seller: 'GSELLER',
      amount: 10000n,
      token: 'CTOKEN',
      createdAt: 1700000100,
    });
    assert.equal(row.id, 'escrow:3:fund');
    assert.equal(row.kind, 'escrow');
    assert.equal(row.txHash, 'f'.repeat(64));
    assert.equal(row.verified, true);
    assert.match(row.receiptHash, /^[0-9a-f]{64}$/);
    assert.equal(row.receiptHash, sha256Hex(row.canonical ?? ''));
    const again = buildEscrowReceiptRow({
      jobId: 3,
      action: 'fund',
      txHash: 'f'.repeat(64),
      buyer: 'GBUYER',
      seller: 'GSELLER',
      amount: '10000',
      token: 'CTOKEN',
      createdAt: 1700000100,
    });
    assert.equal(again.receiptHash, row.receiptHash);
  });

  it('records the signed seller delivery receipt verbatim for deliver', () => {
    const seller = Keypair.random();
    const body = buildReceiptBody({
      network: 'testnet',
      jobId: 4,
      buyer: 'GBUYER',
      seller: seller.publicKey(),
      amount: '10000',
      token: 'CTOKEN',
      specHash: 'a'.repeat(64),
      deliveryHash: 'b'.repeat(64),
      deliveredAt: 1700000200,
      nonce: 'c'.repeat(32),
    });
    const signed = signReceipt(body, seller);
    const hash = computeReceiptHash(body);
    const row = buildEscrowReceiptRow({
      jobId: 4,
      action: 'deliver',
      txHash: 'd'.repeat(64),
      buyer: 'GBUYER',
      seller: seller.publicKey(),
      amount: '10000',
      token: 'CTOKEN',
      signedReceipt: signed,
      onChainReceiptHash: hash,
      createdAt: 1700000200,
    });
    assert.equal(row.receiptHash, hash);
    assert.equal(row.signature, signed.signature);
    assert.equal(row.signer, seller.publicKey());
    assert.equal(row.payloadHash, 'b'.repeat(64));
    assert.equal(row.canonical, JSON.stringify({
      v: 1,
      network: 'testnet',
      job_id: 4,
      buyer: 'GBUYER',
      seller: seller.publicKey(),
      amount: '10000',
      token: 'CTOKEN',
      spec_hash: 'a'.repeat(64),
      delivery_hash: 'b'.repeat(64),
      delivered_at: 1700000200,
      nonce: 'c'.repeat(32),
    }));
    const verified = verifyReceiptJson(row.receiptJson ?? '');
    assert.equal(verified.valid, true);
  });
});

class FakeJobsChain implements JobsChain {
  readonly network = 'testnet';
  readonly escrowId = ESCROW;
  readonly policyId = POLICY;
  private seq = 0;
  private jobCounter = 0;
  calls: Array<{ method: string; args: unknown[] }> = [];
  constructor(private readonly config: Config) {}
  publicKey(role: 'buyer' | 'seller' | 'arbiter' | 'owner' | 'deployer'): string {
    return this.config.signers[role].publicKey();
  }
  private tx(method: string, args: unknown[]): TxResult {
    this.seq += 1;
    this.calls.push({ method, args });
    return { hash: sha256Hex(`${method}:${this.seq}`), ledger: 1000 + this.seq, result: null };
  }
  async getJobCount(): Promise<number> {
    return this.jobCounter;
  }
  async createJob(input: CreateJobChainInput): Promise<TxResult> {
    this.jobCounter += 1;
    const result = this.tx('create', [input]);
    return { ...result, result: BigInt(this.jobCounter) };
  }
  async fund(jobId: number) {
    return this.tx('fund', [jobId]);
  }
  async deliver(jobId: number, deliveryHash: Uint8Array, receiptHash: Uint8Array) {
    return this.tx('deliver', [jobId, Buffer.from(deliveryHash).toString('hex'), Buffer.from(receiptHash).toString('hex')]);
  }
  async approve(jobId: number) {
    return this.tx('approve', [jobId]);
  }
  async autoRelease(jobId: number) {
    return this.tx('autoRelease', [jobId]);
  }
  async dispute(jobId: number, reasonHash: Uint8Array) {
    return this.tx('dispute', [jobId, Buffer.from(reasonHash).toString('hex')]);
  }
  async resolve(jobId: number, buyerRefundBps: number) {
    return this.tx('resolve', [jobId, buyerRefundBps]);
  }
  async cancel(jobId: number) {
    return this.tx('cancel', [jobId]);
  }
  async expire(jobId: number) {
    return this.tx('expire', [jobId]);
  }
}

function makeApp() {
  const config = loadConfig();
  const store = new Store(':memory:');
  const chain = new FakeJobsChain(config);
  const app = new Hono();
  app.route('/api', createJobsRouter({ chain, store, config }));
  return { app, store, chain, config };
}

async function postJson(app: Hono, url: string, body?: unknown) {
  return app.request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}

describe('Jobs orchestration API (fake chain, in-memory store)', () => {
  const stores: Store[] = [];
  afterEach(() => {
    while (stores.length > 0) {
      const s = stores.pop();
      try {
        s?.close();
      } catch {
        // already closed
      }
    }
  });

  function setup() {
    const ctx = makeApp();
    stores.push(ctx.store);
    return ctx;
  }

  it('creates jobs with real incrementing on-chain job ids and validates input', async () => {
    const { app, store } = setup();

    const missingAmount = await postJson(app, '/api/jobs', { spec: 'no amount' });
    assert.equal(missingAmount.status, 400);

    const badSpec = await postJson(app, '/api/jobs', { amount: '10000', specHash: 'xyz' });
    assert.equal(badSpec.status, 400);

    const badWindow = await postJson(app, '/api/jobs', { amount: '10000', spec: 'x', challengeWindow: 5 });
    assert.equal(badWindow.status, 400);

    const badDeadline = await postJson(app, '/api/jobs', { amount: '10000', spec: 'x', deadline: 1 });
    assert.equal(badDeadline.status, 400);

    const first = await postJson(app, '/api/jobs', { amount: '10000', spec: 'Build a report' });
    assert.equal(first.status, 200);
    const firstBody = (await first.json()) as { success: boolean; jobId: number; hash: string; job: { id: number; state: string } };
    assert.equal(firstBody.success, true);
    assert.equal(firstBody.jobId, 1);
    assert.equal(firstBody.job.id, 1);
    assert.equal(firstBody.job.state, 'Created');

    const second = await postJson(app, '/api/jobs', { amount: '25000', spec: 'Second job' });
    const secondBody = (await second.json()) as { jobId: number };
    assert.equal(secondBody.jobId, 2);
    assert.equal(store.listJobs().length, 2);

    const createReceipt = store.getReceipt('escrow:1:create');
    assert.ok(createReceipt);
    assert.equal(createReceipt.txHash, firstBody.hash);
    assert.equal(createReceipt.payee, store.getJob(1)?.seller);
  });

  it('rejects malformed create-job addresses, token, amount and deadline before calling the chain', async () => {
    const { app, store, chain } = setup();
    const before = chain.calls.length;

    const badAddresses = [
      { buyer: 'not-an-address' },
      { seller: 'G' + 'A'.repeat(55) },
      { arbiter: 123 },
      { token: 'not-a-contract' },
    ];
    for (const patch of badAddresses) {
      const res = await postJson(app, '/api/jobs', { amount: '10000', spec: 'x', ...patch });
      assert.equal(res.status, 400, JSON.stringify(patch));
      const body = (await res.json()) as { code?: string };
      assert.equal(body.code, 'INVALID_ADDRESS', JSON.stringify(patch));
    }

    const badAmounts: unknown[] = ['1.5', 'abc', 1.5, Number.MAX_SAFE_INTEGER + 2, true, {}, [], (2n ** 127n).toString()];
    for (const amount of badAmounts) {
      const res = await postJson(app, '/api/jobs', { amount, spec: 'x' });
      assert.equal(res.status, 400, `amount=${String(amount)}`);
    }
    const tooLarge = await postJson(app, '/api/jobs', { amount: (2n ** 127n).toString(), spec: 'x' });
    assert.equal(tooLarge.status, 400);
    assert.equal(((await tooLarge.json()) as { code?: string }).code, 'INVALID_AMOUNT');

    const badDeadline = await postJson(app, '/api/jobs', {
      amount: '10000',
      spec: 'x',
      deadline: Number.MAX_SAFE_INTEGER + 2,
    });
    assert.equal(badDeadline.status, 400);

    assert.equal(chain.calls.length, before, 'no createJob call for rejected input');
    assert.equal(store.listJobs().length, 0);
  });

  it('rejects non-scalar resolve bps values before calling the chain', async () => {
    const { app, chain } = setup();
    const created = await postJson(app, '/api/jobs', { amount: '10000', spec: 'resolve guard' });
    const { jobId } = (await created.json()) as { jobId: number };
    await postJson(app, `/api/jobs/${jobId}/fund`);
    await postJson(app, `/api/jobs/${jobId}/deliver`, { payload: 'proof' });
    await postJson(app, `/api/jobs/${jobId}/dispute`, { reason: 'bad' });
    const before = chain.calls.length;

    for (const bad of [true, {}, [], null, '']) {
      const res = await postJson(app, `/api/jobs/${jobId}/resolve`, { buyerRefundBps: bad });
      assert.equal(res.status, 400, JSON.stringify(bad));
    }
    assert.equal(chain.calls.length, before, 'no resolve call for rejected bps');
  });

  it('runs the full happy path create -> fund -> deliver(payload) -> approve with receipts and CSV', async () => {
    const { app, store } = setup();
    const created = await postJson(app, '/api/jobs', {
      amount: '10000',
      spec: 'Deliver a CSV analysis report',
      challengeWindow: 300,
    });
    const createdBody = (await created.json()) as { jobId: number; hash: string };
    const id = createdBody.jobId;
    assert.equal(id, 1);

    const funded = await postJson(app, `/api/jobs/${id}/fund`);
    assert.equal(funded.status, 200);
    const fundedBody = (await funded.json()) as { hash: string; state: string };
    assert.equal(fundedBody.state, 'Funded');

    const payload = 'delivery "v1", line1\nline2 with, commas';
    const delivered = await postJson(app, `/api/jobs/${id}/deliver`, { payload });
    assert.equal(delivered.status, 200);
    const deliveredBody = (await delivered.json()) as {
      hash: string;
      state: string;
      deliveryHash: string;
      receiptHash: string;
      receipt: Record<string, unknown>;
    };
    assert.equal(deliveredBody.state, 'Delivered');
    assert.equal(deliveredBody.deliveryHash, sha256Hex(payload));
    assert.equal(deliveredBody.receipt.delivery_hash, sha256Hex(payload));
    assert.equal(deliveredBody.receiptHash, sha256Hex(JSON.stringify({
      v: 1,
      network: 'testnet',
      job_id: id,
      buyer: deliveredBody.receipt.buyer,
      seller: deliveredBody.receipt.seller,
      amount: deliveredBody.receipt.amount,
      token: deliveredBody.receipt.token,
      spec_hash: deliveredBody.receipt.spec_hash,
      delivery_hash: deliveredBody.receipt.delivery_hash,
      delivered_at: deliveredBody.receipt.delivered_at,
      nonce: deliveredBody.receipt.nonce,
    })));
    const verified = verifyReceipt(deliveredBody.receipt, { payload });
    assert.equal(verified.valid, true);

    const approved = await postJson(app, `/api/jobs/${id}/approve`);
    assert.equal(approved.status, 200);
    const approvedBody = (await approved.json()) as { hash: string; state: string };
    assert.equal(approvedBody.state, 'Released');

    const jobRes = await app.request(`/api/jobs/${id}`);
    const jobBody = (await jobRes.json()) as {
      job: { state: string; deliveryHash: string; receiptHash: string; buyerRefund: string; sellerPayout: string; tx: Record<string, string> };
    };
    assert.equal(jobBody.job.state, 'Released');
    assert.equal(jobBody.job.deliveryHash, deliveredBody.deliveryHash);
    assert.equal(jobBody.job.receiptHash, deliveredBody.receiptHash);
    assert.equal(jobBody.job.buyerRefund, '0');
    assert.equal(jobBody.job.sellerPayout, '10000');
    assert.equal(jobBody.job.tx.create, createdBody.hash);
    assert.equal(jobBody.job.tx.fund, fundedBody.hash);
    assert.equal(jobBody.job.tx.deliver, deliveredBody.hash);
    assert.equal(jobBody.job.tx.approve, approvedBody.hash);

    const deliverable = store.getDeliverable(id);
    assert.ok(deliverable);
    assert.equal(deliverable.payload, payload);
    assert.equal(deliverable.deliveryHash, deliveredBody.deliveryHash);
    assert.equal(deliverable.verifiedPayloadHash, true);

    const receiptsRes = await app.request(`/api/jobs/${id}/receipts`);
    const receiptsBody = (await receiptsRes.json()) as { receipts: Array<{ id: string; txHash: string }> };
    assert.deepEqual(
      receiptsBody.receipts.map((r) => r.id),
      ['escrow:1:create', 'escrow:1:fund', 'escrow:1:deliver', 'escrow:1:approve'],
    );
    assert.deepEqual(
      receiptsBody.receipts.map((r) => r.txHash),
      [createdBody.hash, fundedBody.hash, deliveredBody.hash, approvedBody.hash],
    );

    // CSV export
    const csvRes = await app.request(`/api/jobs/${id}/receipts.csv`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') ?? '', /^text\/csv/);
    assert.match(csvRes.headers.get('content-disposition') ?? '', /job-1-receipts\.csv/);
    const csvText = await csvRes.text();
    assert.ok(csvText.endsWith('\r\n'));
    const rows = parseCsv(csvText);
    assert.equal(rows.length, 5);
    assert.deepEqual(rows[0], [...RECEIPT_CSV_HEADERS]);
    for (const row of rows) assert.equal(row.length, RECEIPT_CSV_HEADERS.length);
    const deliverRow = rows.find((r) => r[0] === 'escrow:1:deliver');
    assert.ok(deliverRow);
    const col = (name: string) => deliverRow[RECEIPT_CSV_HEADERS.indexOf(name as (typeof RECEIPT_CSV_HEADERS)[number])];
    assert.equal(col('txHash'), deliveredBody.hash);
    assert.equal(col('payloadHash'), deliveredBody.deliveryHash);
    assert.equal(col('receiptHash'), deliveredBody.receiptHash);
    assert.equal(col('canonical'), JSON.stringify(deliveredBody.receipt, Object.keys(deliveredBody.receipt).filter((k) => k !== 'signature' && k !== 'signer')));
    assert.match(col('canonical'), /,/);
  });

  it('supports dispute -> resolve with basis points and rejects invalid bps', async () => {
    const { app } = setup();
    const created = await postJson(app, '/api/jobs', { amount: '10000', spec: 'Dispute path' });
    const { jobId } = (await created.json()) as { jobId: number };
    await postJson(app, `/api/jobs/${jobId}/fund`);
    const delivered = await postJson(app, `/api/jobs/${jobId}/deliver`, {
      deliveryHash: '1'.repeat(64),
      receiptHash: '2'.repeat(64),
    });
    assert.equal(delivered.status, 200);

    const dispute = await postJson(app, `/api/jobs/${jobId}/dispute`, { reason: 'spec not met' });
    assert.equal(dispute.status, 200);
    const disputeBody = (await dispute.json()) as { state: string; disputeReasonHash: string };
    assert.equal(disputeBody.state, 'Disputed');
    assert.equal(disputeBody.disputeReasonHash, sha256Hex('spec not met'));

    const missingBps = await postJson(app, `/api/jobs/${jobId}/resolve`, {});
    assert.equal(missingBps.status, 400);
    const badBps = await postJson(app, `/api/jobs/${jobId}/resolve`, { buyerRefundBps: 10001 });
    assert.equal(badBps.status, 400);

    const resolved = await postJson(app, `/api/jobs/${jobId}/resolve`, { buyerRefundBps: 5000 });
    assert.equal(resolved.status, 200);
    const resolvedBody = (await resolved.json()) as {
      state: string;
      buyerRefund: string;
      sellerPayout: string;
      buyerRefundBps: number;
    };
    assert.equal(resolvedBody.state, 'Resolved');
    assert.equal(resolvedBody.buyerRefund, '5000');
    assert.equal(resolvedBody.sellerPayout, '5000');
    assert.equal(resolvedBody.buyerRefundBps, 5000);
  });

  it('supports cancel, expire, auto-release and timeline/receipt listing', async () => {
    const { app, store } = setup();

    const a = (await (await postJson(app, '/api/jobs', { amount: '100', spec: 'A' })).json()) as { jobId: number };
    const cancel = await postJson(app, `/api/jobs/${a.jobId}/cancel`);
    assert.equal(cancel.status, 200);
    assert.equal(((await cancel.json()) as { state: string }).state, 'Cancelled');

    const b = (await (await postJson(app, '/api/jobs', { amount: '200', spec: 'B' })).json()) as { jobId: number };
    await postJson(app, `/api/jobs/${b.jobId}/fund`);
    const expire = await postJson(app, `/api/jobs/${b.jobId}/expire`);
    assert.equal(expire.status, 200);
    const expireBody = (await expire.json()) as { state: string };
    assert.equal(expireBody.state, 'Refunded');

    const c = (await (await postJson(app, '/api/jobs', { amount: '300', spec: 'C' })).json()) as { jobId: number };
    await postJson(app, `/api/jobs/${c.jobId}/fund`);
    await postJson(app, `/api/jobs/${c.jobId}/deliver`, {
      deliveryHash: '3'.repeat(64),
      receiptHash: '4'.repeat(64),
    });
    const auto = await postJson(app, `/api/jobs/${c.jobId}/auto-release`);
    assert.equal(auto.status, 200);
    assert.equal(((await auto.json()) as { state: string }).state, 'Released');

    store.addJobEvent({
      jobId: a.jobId,
      contractId: ESCROW,
      kind: 'JobCancelled',
      ledger: 500,
      txHash: 'e'.repeat(64),
      at: 1700000500,
      data: { job_id: a.jobId },
    });
    const timelineRes = await app.request(`/api/jobs/${a.jobId}/timeline`);
    const timelineBody = (await timelineRes.json()) as {
      events: Array<{ kind: string; txHash: string }>;
      timeline: Array<{ kind: string; txHash: string; ledger: number }>;
    };
    assert.equal(timelineBody.events.length, 1);
    assert.equal(timelineBody.timeline[0].kind, 'JobCancelled');
    assert.equal(timelineBody.timeline[0].txHash, 'e'.repeat(64));

    const unknown = await app.request('/api/jobs/999');
    assert.equal(unknown.status, 404);
    const badId = await app.request('/api/jobs/abc');
    assert.equal(badId.status, 400);
    const unknownTimeline = await app.request('/api/jobs/999/timeline');
    assert.equal(unknownTimeline.status, 404);

    const allReceipts = await app.request('/api/receipts?kind=escrow');
    const allBody = (await allReceipts.json()) as { receipts: Array<{ kind: string; txHash: string }> };
    assert.equal(allBody.receipts.length, 9);
    assert.ok(allBody.receipts.every((r) => r.kind === 'escrow' && r.txHash.length === 64));
    const badKind = await app.request('/api/receipts?kind=nope');
    assert.equal(badKind.status, 400);
    const allCsv = await app.request('/api/receipts.csv');
    assert.equal(allCsv.status, 200);
    assert.equal(parseCsv(await allCsv.text()).length, 10);
  });
});

describe('receiptsToCsv escaping round-trip', () => {
  it('escapes commas, quotes and newlines in ledger fields', () => {
    const csv = receiptsToCsv([
      {
        id: 'escrow:1:create',
        kind: 'escrow',
        jobId: 1,
        resource: null,
        payer: 'Buyer, "Inc"',
        payee: 'Seller\nLtd',
        amount: '10000',
        token: 'CTOKEN',
        payloadHash: null,
        receiptHash: 'a'.repeat(64),
        signature: null,
        signer: null,
        canonical: '{"a":"b,c","quote":"x""y"}',
        receiptJson: null,
        txHash: 'b'.repeat(64),
        verified: true,
        createdAt: 1700000000,
      },
    ]);
    assert.ok(csv.includes('"Buyer, ""Inc"""'));
    assert.ok(csv.includes('"Seller\nLtd"'));
    const rows = parseCsv(csv);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].length, RECEIPT_CSV_HEADERS.length);
    assert.equal(rows[1][3], 'Buyer, "Inc"');
    assert.equal(rows[1][4], 'Seller\nLtd');
    assert.equal(rows[1][12], '{"a":"b,c","quote":"x""y"}');
  });
});
