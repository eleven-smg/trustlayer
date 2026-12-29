/**
 * Soroban chain client for TrustLayer.
 *
 * `ChainPort` is the seam used by orchestration + tests; `SorobanChain` is the
 * production implementation over Stellar RPC (simulate -> assemble -> sign -> send -> poll).
 */
import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { Config, SignerRole } from './config.js';
import {
  ESCROW_ERRORS,
  JOB_STATES,
  anyBytesToHex,
  policyReason,
  sleep,
  stateFromCode,
  toBigInt,
  toNumber,
  type JobState,
} from './domain.js';
import { AppError, contractErrorInfo, hostErrorCode, upstream } from './errors.js';

export interface TxResult {
  hash: string;
  ledger: number | null;
  result: unknown;
}

export interface ChainJob {
  id: number;
  buyer: string;
  seller: string;
  token: string;
  amount: bigint;
  deadline: number;
  challengeWindow: number;
  arbiter: string;
  specHash: string;
  state: JobState;
  createdAt: number;
  fundedAt: number;
  deliveredAt: number;
  resolvedAt: number;
  deliveryHash: string | null;
  receiptHash: string | null;
  disputeReasonHash: string | null;
  buyerRefundBps: number;
}

export interface ChainPolicy {
  owner: string;
  agent: string;
  token: string;
  perTxCap: bigint;
  dailyCap: bigint;
  allowlistOnly: boolean;
  paused: boolean;
  spentToday: bigint;
  dayStart: number;
  totalSpent: bigint;
  totalTxs: number;
  updatedAt: number;
}

export interface ChainEvent {
  contractId: string;
  kind: string;
  jobId: number | null;
  ledger: number;
  txHash: string;
  at: number | null;
  data: Record<string, unknown>;
}

export interface TxSummary {
  hash: string;
  successful: boolean;
  ledger: number;
  createdAt: number | null;
  sourceAccount: string | null;
  invoke: {
    contractId: string;
    fnName: string;
    args: unknown[];
  } | null;
}

export interface CreateJobChainInput {
  buyer: string;
  seller: string;
  token: string;
  amount: bigint;
  deadline: number;
  challengeWindow: number;
  arbiter: string;
  specHash: Uint8Array;
}

export interface SetPolicyChainInput {
  owner: string;
  agent: string;
  token: string;
  perTxCap: bigint;
  dailyCap: bigint;
  allowlistOnly: boolean;
}

export interface ChainPort {
  readonly network: string;
  readonly rpcUrl: string;
  readonly explorerBase: string;
  readonly escrowId: string;
  readonly policyId: string;
  publicKey(role: SignerRole): string;
  health(): Promise<{ status: string; latestLedger: number; oldestLedger?: number }>;
  getTokenBalance(address: string): Promise<bigint>;
  getJob(jobId: number): Promise<ChainJob | null>;
  getJobCount(): Promise<number>;
  getPolicy(agent: string): Promise<ChainPolicy | null>;
  isAllowed(agent: string, seller: string): Promise<boolean>;
  checkSpend(agent: string, seller: string, amount: bigint): Promise<{ code: number; ledger: number }>;
  createJob(input: CreateJobChainInput): Promise<TxResult>;
  fund(jobId: number): Promise<TxResult>;
  deliver(jobId: number, deliveryHash: Uint8Array, receiptHash: Uint8Array): Promise<TxResult>;
  approve(jobId: number): Promise<TxResult>;
  autoRelease(jobId: number): Promise<TxResult>;
  dispute(jobId: number, reasonHash: Uint8Array): Promise<TxResult>;
  resolve(jobId: number, buyerRefundBps: number): Promise<TxResult>;
  cancel(jobId: number): Promise<TxResult>;
  expire(jobId: number): Promise<TxResult>;
  setPolicy(input: SetPolicyChainInput): Promise<TxResult>;
  setPaused(agent: string, paused: boolean): Promise<TxResult>;
  setAllowed(agent: string, seller: string, allowed: boolean): Promise<TxResult>;
  transferToken(role: SignerRole, to: string, amount: bigint): Promise<TxResult>;
  getTransaction(hash: string): Promise<TxSummary | null>;
  getEvents(opts: { cursor?: string | null; startLedger?: number; limit?: number }): Promise<{
    events: ChainEvent[];
    cursor: string | null;
    latestLedger: number;
  }>;
}

// ------------------------------------------------------------------ helpers

export function bytes32ScVal(bytes: Uint8Array): xdr.ScVal {
  if (bytes.length !== 32) throw new Error(`Expected 32 bytes, got ${bytes.length}`);
  return xdr.ScVal.scvBytes(Buffer.from(bytes));
}

export function addressScVal(address: string): xdr.ScVal {
  return Address.fromString(address).toScVal();
}

export function u64ScVal(value: number | bigint): xdr.ScVal {
  return nativeToScVal(BigInt(value), { type: 'u64' });
}

export function i128ScVal(value: bigint): xdr.ScVal {
  return nativeToScVal(value, { type: 'i128' });
}

export function u32ScVal(value: number): xdr.ScVal {
  return nativeToScVal(value, { type: 'u32' });
}

export function boolScVal(value: boolean): xdr.ScVal {
  return nativeToScVal(value, { type: 'bool' });
}

export function optionAddressScVal(address: string | null): xdr.ScVal {
  return address ? addressScVal(address) : xdr.ScVal.scvVoid();
}

/** Convert SDK-decoded values into JSON-safe values (bigint -> string, bytes -> hex). */
export function toJsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return anyBytesToHex(value);
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = toJsonSafe(v);
    return out;
  }
  return value;
}

function pick(obj: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
}

export function normalizeChainJob(raw: unknown): ChainJob | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.id === undefined) return null;
  const stateRaw = r.state;
  const state = typeof stateRaw === 'string' && (JOB_STATES as readonly string[]).includes(stateRaw)
    ? (stateRaw as JobState)
    : stateFromCode(toNumber(stateRaw, 'state'));
  return {
    id: toNumber(r.id, 'id'),
    buyer: String(r.buyer),
    seller: String(r.seller),
    token: String(r.token),
    amount: toBigInt(r.amount, 'amount'),
    deadline: toNumber(r.deadline, 'deadline'),
    challengeWindow: toNumber(pick(r, 'challenge_window', 'challengeWindow'), 'challenge_window'),
    arbiter: String(r.arbiter),
    specHash: anyBytesToHex(pick(r, 'spec_hash', 'specHash')) ?? '',
    state,
    createdAt: toNumber(pick(r, 'created_at', 'createdAt') ?? 0, 'created_at'),
    fundedAt: toNumber(pick(r, 'funded_at', 'fundedAt') ?? 0, 'funded_at'),
    deliveredAt: toNumber(pick(r, 'delivered_at', 'deliveredAt') ?? 0, 'delivered_at'),
    resolvedAt: toNumber(pick(r, 'resolved_at', 'resolvedAt') ?? 0, 'resolved_at'),
    deliveryHash: anyBytesToHex(pick(r, 'delivery_hash', 'deliveryHash')),
    receiptHash: anyBytesToHex(pick(r, 'receipt_hash', 'receiptHash')),
    disputeReasonHash: anyBytesToHex(pick(r, 'dispute_reason_hash', 'disputeReasonHash')),
    buyerRefundBps: toNumber(pick(r, 'buyer_refund_bps', 'buyerRefundBps') ?? 0, 'buyer_refund_bps'),
  };
}

export function normalizeChainPolicy(raw: unknown): ChainPolicy | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!r.agent) return null;
  return {
    owner: String(r.owner),
    agent: String(r.agent),
    token: String(r.token),
    perTxCap: toBigInt(r.per_tx_cap ?? r.perTxCap ?? 0, 'per_tx_cap'),
    dailyCap: toBigInt(r.daily_cap ?? r.dailyCap ?? 0, 'daily_cap'),
    allowlistOnly: Boolean(r.allowlist_only ?? r.allowlistOnly),
    paused: Boolean(r.paused),
    spentToday: toBigInt(r.spent_today ?? r.spentToday ?? 0, 'spent_today'),
    dayStart: toNumber(r.day_start ?? r.dayStart ?? 0, 'day_start'),
    totalSpent: toBigInt(r.total_spent ?? r.totalSpent ?? 0, 'total_spent'),
    totalTxs: toNumber(r.total_txs ?? r.totalTxs ?? 0, 'total_txs'),
    updatedAt: toNumber(r.updated_at ?? r.updatedAt ?? 0, 'updated_at'),
  };
}

function isoToUnix(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return value;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

// ------------------------------------------------------------------ decoded XDR helpers

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Read a member from either an SDK xdr class instance (where the member is a
 * method such as `v1()` or `sourceAccount()`) or the plain decoded objects
 * returned by newer `@stellar/stellar-sdk` RPC clients (where the member is a
 * property such as `v1` or `sourceAccount`). Method-style members are invoked
 * with the owning object as `this`.
 */
function getMember(obj: unknown, key: string): unknown {
  if (!isRecord(obj)) return undefined;
  const value = obj[key];
  if (typeof value === 'function') {
    return (value as (...args: unknown[]) => unknown).call(obj);
  }
  return value;
}

function unionKind(value: unknown): string | null {
  if (isRecord(value) && typeof value.type === 'string') return value.type;
  try {
    const sw = getMember(value, 'switch');
    if (isRecord(sw) && typeof sw.name === 'string') return sw.name;
  } catch {
    // not a switchable xdr union
  }
  return null;
}

function extractBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (isRecord(value) && value.value instanceof Uint8Array) return value.value;
  return null;
}

/** Resolve the inner Transaction from either a decoded envelope object or an xdr.TransactionEnvelope. */
function extractTransaction(envelope: unknown): unknown {
  const kind = unionKind(envelope);
  if (kind === 'envelopeTypeTx') {
    const v1 = getMember(envelope, 'v1');
    return getMember(v1, 'tx');
  }
  if (kind === 'envelopeTypeTxFeeBump') {
    const feeBump = getMember(envelope, 'feeBump');
    const outerTx = getMember(feeBump, 'tx');
    const innerTx = getMember(outerTx, 'innerTx');
    const v1 = getMember(innerTx, 'v1');
    return getMember(v1, 'tx');
  }
  if (kind === 'envelopeTypeTxV0') {
    const v0 = getMember(envelope, 'v0');
    return getMember(v0, 'tx');
  }
  return null;
}

function parseEnvelope(raw: unknown): unknown {
  if (typeof raw === 'string') {
    return xdr.TransactionEnvelope.fromXDR(raw, 'base64');
  }
  return raw;
}

function extractSourceAccount(tx: unknown): string | null {
  try {
    const src = getMember(tx, 'sourceAccount');
    const sw = unionKind(src);
    if (sw === 'keyTypeEd25519') {
      const bytes = extractBytes(getMember(src, 'ed25519'));
      if (bytes) return Address.account(Buffer.from(bytes)).toString();
    }
    if (sw === 'keyTypeMuxedEd25519') {
      const med = getMember(src, 'med25519');
      const bytes = extractBytes(getMember(med, 'ed25519'));
      if (bytes) return Address.account(Buffer.from(bytes)).toString();
    }
  } catch {
    // source account extraction is best-effort
  }
  return null;
}

function extractInvoke(tx: unknown): TxSummary['invoke'] {
  const ops = getMember(tx, 'operations');
  if (!Array.isArray(ops)) return null;
  for (const op of ops) {
    const body = getMember(op, 'body');
    if (unionKind(body) !== 'invokeHostFunction') continue;
    const invOp = getMember(body, 'invokeHostFunctionOp');
    const hf = getMember(invOp, 'hostFunction');
    if (unionKind(hf) !== 'hostFunctionTypeInvokeContract') continue;
    const ic = getMember(hf, 'invokeContract');
    const contractAddress = getMember(ic, 'contractAddress');
    const fnNameRaw = getMember(ic, 'functionName');
    const argsRaw = getMember(ic, 'args');
    if (!contractAddress || fnNameRaw === undefined || fnNameRaw === null || !Array.isArray(argsRaw)) continue;
    const contractId = Address.fromScAddress(contractAddress as xdr.ScAddress).toString();
    const fnName = String(fnNameRaw);
    const args = argsRaw.map((a) => toJsonSafe(scValToNative(a as xdr.ScVal)));
    return { contractId, fnName, args };
  }
  return null;
}

// ------------------------------------------------------------------ client

export class SorobanChain implements ChainPort {
  private readonly server: rpc.Server;
  private readonly accountCache = new Map<string, { account: Awaited<ReturnType<rpc.Server['getAccount']>>; at: number }>();
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(private readonly config: Config) {
    this.server = new rpc.Server(config.rpcUrl, { allowHttp: config.rpcUrl.startsWith('http://') });
  }

  get network(): string {
    return this.config.network;
  }
  get rpcUrl(): string {
    return this.config.rpcUrl;
  }
  get explorerBase(): string {
    return this.config.explorerBase;
  }
  get escrowId(): string {
    return this.config.escrowId;
  }
  get policyId(): string {
    return this.config.policyId;
  }

  publicKey(role: SignerRole): string {
    return this.config.signers[role].publicKey();
  }

  private signer(role: SignerRole): Keypair {
    return this.config.signers[role];
  }

  private ensureDeployed(): void {
    if (!this.config.escrowId || !this.config.policyId) {
      throw new AppError(503, 'NOT_DEPLOYED', 'Contracts are not deployed yet. Run `npm run deploy` first.', {
        escrowId: this.config.escrowId,
        policyId: this.config.policyId,
      });
    }
  }

  async health(): Promise<{ status: string; latestLedger: number; oldestLedger?: number }> {
    const res = (await this.server.getHealth()) as unknown as {
      status: string;
      latestLedger: number;
      oldestLedger?: number;
    };
    return { status: res.status, latestLedger: res.latestLedger, oldestLedger: res.oldestLedger };
  }

  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.locks.set(
      key,
      next.catch(() => undefined),
    );
    try {
      return await next;
    } finally {
      if (this.locks.get(key) === next) this.locks.delete(key);
    }
  }

  private async account(publicKey: string, forceRefresh = false) {
    const cached = this.accountCache.get(publicKey);
    if (!forceRefresh && cached && Date.now() - cached.at < 20_000) return cached.account;
    const account = await this.server.getAccount(publicKey);
    this.accountCache.set(publicKey, { account, at: Date.now() });
    return account;
  }

  private async buildTx(source: string, contractId: string, method: string, args: xdr.ScVal[], refresh = false) {
    const account = await this.account(source, refresh);
    return new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(new Contract(contractId).call(method, ...args))
      .setTimeout(60)
      .build();
  }

  /** Simulate a read-only contract call and return the decoded result. */
  private async read(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<unknown> {
    this.ensureDeployed();
    const tx = await this.buildTx(this.signer('buyer').publicKey(), contractId, method, args);
    let sim: Awaited<ReturnType<rpc.Server['simulateTransaction']>>;
    try {
      sim = await this.server.simulateTransaction(tx);
    } catch (err) {
      throw upstream('RPC_UNAVAILABLE', `Soroban RPC unavailable: ${(err as Error).message}`);
    }
    if (rpc.Api.isSimulationError(sim)) {
      throw this.contractRejection(sim.error, contractId);
    }
    const success = sim as rpc.Api.SimulateTransactionSuccessResponse;
    return success.result ? scValToNative(success.result.retval) : null;
  }

  private contractRejection(errorMessage: string, contractId: string): AppError {
    const code = hostErrorCode(errorMessage);
    if (code == null) {
      return new AppError(422, 'SIMULATION_FAILED', 'Contract simulation failed.', { rpcError: errorMessage });
    }
    const kind: 'escrow' | 'policy' = contractId === this.config.escrowId ? 'escrow' : 'policy';
    const info = contractErrorInfo(kind, code);
    return new AppError(422, 'CONTRACT_REJECTED', info.message, {
      contract: kind,
      contractCode: code,
      contractError: info.name,
    });
  }

  /** Submit a state-changing call signed by `role`, with per-signer serialization. */
  private async invoke(
    role: SignerRole,
    contractId: string,
    method: string,
    args: xdr.ScVal[],
    contractKind: 'escrow' | 'policy',
  ): Promise<TxResult> {
    this.ensureDeployed();
    const signer = this.signer(role);
    return this.withLock(signer.publicKey(), async () => {
      let tx = await this.buildTx(signer.publicKey(), contractId, method, args, true);
      let sim: Awaited<ReturnType<rpc.Server['simulateTransaction']>>;
      try {
        sim = await this.server.simulateTransaction(tx);
      } catch (err) {
        throw upstream('RPC_UNAVAILABLE', `Soroban RPC unavailable: ${(err as Error).message}`);
      }
      if (rpc.Api.isSimulationError(sim)) {
        const code = hostErrorCode(sim.error);
        if (code != null) {
          const info = contractErrorInfo(contractKind, code);
          throw new AppError(422, 'CONTRACT_REJECTED', info.message, {
            contract: contractKind,
            contractCode: code,
            contractError: info.name,
            policyCode: contractKind === 'policy' ? code : undefined,
          });
        }
        throw new AppError(422, 'SIMULATION_FAILED', 'Contract simulation failed.', { rpcError: sim.error });
      }

      const assembled = rpc.assembleTransaction(tx, sim as rpc.Api.SimulateTransactionSuccessResponse);
      const prepared = typeof (assembled as unknown as { build?: () => unknown }).build === 'function'
        ? (assembled as unknown as { build: () => typeof tx }).build()
        : (assembled as unknown as typeof tx);
      prepared.sign(signer);

      let sent: Awaited<ReturnType<rpc.Server['sendTransaction']>>;
      try {
        sent = await this.server.sendTransaction(prepared);
      } catch (err) {
        throw upstream('SUBMIT_FAILED', `Failed to submit transaction: ${(err as Error).message}`);
      }
      if (sent.status === 'ERROR') {
        throw new AppError(422, 'TX_REJECTED', 'The network rejected the transaction.', {
          hash: sent.hash,
          errorResultXdr: (sent as unknown as { errorResultXdr?: string }).errorResultXdr ?? null,
        });
      }

      const hash = sent.hash;
      for (let i = 0; i < 40; i++) {
        await sleep(1000);
        const txRes = await this.server.getTransaction(hash);
        if (txRes.status === rpc.Api.GetTransactionStatus.SUCCESS) {
          const result = txRes.resultMetaXdr
            ? (() => {
                try {
                  const meta = xdr.TransactionMeta.fromXDR(String(txRes.resultMetaXdr), 'base64');
                  const sorobanMeta = (meta as any).sorobanMeta();
                  if (!sorobanMeta) return null;
                  const retval = sorobanMeta.returnValue();
                  return retval ? scValToNative(retval) : null;
                } catch {
                  return null;
                }
              })()
            : null;
          return { hash, ledger: txRes.ledger ?? null, result };
        }
        if (txRes.status === rpc.Api.GetTransactionStatus.FAILED) {
          throw new AppError(422, 'TX_FAILED', 'Transaction failed on-chain.', {
            hash,
            ledger: txRes.ledger,
          });
        }
      }
      throw new AppError(504, 'TX_TIMEOUT', 'Transaction was submitted but not confirmed in time.', { hash });
    });
  }

  // ------------------------------------------------------------------ reads

  async getTokenBalance(address: string): Promise<bigint> {
    const res = (await this.read(this.config.token.contractId, 'balance', [addressScVal(address)])) as bigint | number;
    return BigInt(res);
  }

  async getJob(jobId: number): Promise<ChainJob | null> {
    const raw = await this.read(this.config.escrowId, 'get_job', [u64ScVal(jobId)]);
    return normalizeChainJob(raw);
  }

  async getJobCount(): Promise<number> {
    const raw = await this.read(this.config.escrowId, 'job_count');
    return toNumber(raw, 'job_count');
  }

  async getPolicy(agent: string): Promise<ChainPolicy | null> {
    const raw = await this.read(this.config.policyId, 'get_policy', [addressScVal(agent)]);
    return normalizeChainPolicy(raw);
  }

  async isAllowed(agent: string, seller: string): Promise<boolean> {
    const raw = await this.read(this.config.policyId, 'is_allowed', [addressScVal(agent), addressScVal(seller)]);
    return Boolean(raw);
  }

  async checkSpend(agent: string, seller: string, amount: bigint): Promise<{ code: number; ledger: number }> {
    const latest = await this.health();
    const raw = await this.read(this.config.policyId, 'check_spend', [
      addressScVal(agent),
      addressScVal(seller),
      i128ScVal(amount),
    ]);
    return { code: toNumber(raw, 'check_spend'), ledger: latest.latestLedger };
  }

  // ---------------------------------------------------------------- actions

  async createJob(input: CreateJobChainInput): Promise<TxResult> {
    return this.invoke(
      'buyer',
      this.config.escrowId,
      'create_job',
      [
        addressScVal(input.buyer),
        addressScVal(input.seller),
        addressScVal(input.token),
        i128ScVal(input.amount),
        u64ScVal(input.deadline),
        u64ScVal(input.challengeWindow),
        addressScVal(input.arbiter),
        bytes32ScVal(input.specHash),
      ],
      'escrow',
    );
  }

  fund(jobId: number): Promise<TxResult> {
    return this.invoke('buyer', this.config.escrowId, 'fund', [u64ScVal(jobId)], 'escrow');
  }

  deliver(jobId: number, deliveryHash: Uint8Array, receiptHash: Uint8Array): Promise<TxResult> {
    return this.invoke(
      'seller',
      this.config.escrowId,
      'deliver',
      [u64ScVal(jobId), bytes32ScVal(deliveryHash), bytes32ScVal(receiptHash)],
      'escrow',
    );
  }

  approve(jobId: number): Promise<TxResult> {
    return this.invoke('buyer', this.config.escrowId, 'approve', [u64ScVal(jobId)], 'escrow');
  }

  autoRelease(jobId: number): Promise<TxResult> {
    return this.invoke('buyer', this.config.escrowId, 'auto_release', [u64ScVal(jobId)], 'escrow');
  }

  dispute(jobId: number, reasonHash: Uint8Array): Promise<TxResult> {
    return this.invoke('buyer', this.config.escrowId, 'dispute', [u64ScVal(jobId), bytes32ScVal(reasonHash)], 'escrow');
  }

  resolve(jobId: number, buyerRefundBps: number): Promise<TxResult> {
    return this.invoke(
      'arbiter',
      this.config.escrowId,
      'resolve',
      [u64ScVal(jobId), u32ScVal(buyerRefundBps)],
      'escrow',
    );
  }

  cancel(jobId: number): Promise<TxResult> {
    return this.invoke('buyer', this.config.escrowId, 'cancel', [u64ScVal(jobId)], 'escrow');
  }

  expire(jobId: number): Promise<TxResult> {
    return this.invoke('buyer', this.config.escrowId, 'expire', [u64ScVal(jobId)], 'escrow');
  }

  setPolicy(input: SetPolicyChainInput): Promise<TxResult> {
    return this.invoke(
      'owner',
      this.config.policyId,
      'set_policy',
      [
        addressScVal(input.owner),
        addressScVal(input.agent),
        addressScVal(input.token),
        i128ScVal(input.perTxCap),
        i128ScVal(input.dailyCap),
        boolScVal(input.allowlistOnly),
      ],
      'policy',
    );
  }

  setPaused(agent: string, paused: boolean): Promise<TxResult> {
    return this.invoke(
      'owner',
      this.config.policyId,
      'set_paused',
      [addressScVal(this.signer('owner').publicKey()), addressScVal(agent), boolScVal(paused)],
      'policy',
    );
  }

  setAllowed(agent: string, seller: string, allowed: boolean): Promise<TxResult> {
    return this.invoke(
      'owner',
      this.config.policyId,
      allowed ? 'allow_seller' : 'revoke_seller',
      [addressScVal(this.signer('owner').publicKey()), addressScVal(agent), addressScVal(seller)],
      'policy',
    );
  }

  /** Direct SEP-41 transfer signed by a role (buyer pays the seller's x402 endpoint). */
  transferToken(role: SignerRole, to: string, amount: bigint): Promise<TxResult> {
    return this.invoke(
      role,
      this.config.token.contractId,
      'transfer',
      [addressScVal(this.signer(role).publicKey()), addressScVal(to), i128ScVal(amount)],
      'policy',
    );
  }

  // ------------------------------------------------------------ tx + events

  async getTransaction(hash: string): Promise<TxSummary | null> {
    let res: Awaited<ReturnType<rpc.Server['getTransaction']>>;
    try {
      res = await this.server.getTransaction(hash);
    } catch (err) {
      throw upstream('RPC_UNAVAILABLE', `Soroban RPC unavailable: ${(err as Error).message}`);
    }
    if (!res || res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return null;
    const successful = res.status === rpc.Api.GetTransactionStatus.SUCCESS;
    let sourceAccount: string | null = null;
    let invoke: TxSummary['invoke'] = null;
    try {
      // SDK 17.5 returns envelopeXdr as an already-decoded TransactionEnvelopeTx
      // object; older clients returned a base64 string. Parse both shapes.
      const envelope = parseEnvelope(res.envelopeXdr);
      const tx = extractTransaction(envelope);
      if (tx) {
        sourceAccount = extractSourceAccount(tx);
        invoke = extractInvoke(tx);
      }
    } catch {
      // Envelope parsing is best-effort; status/ledger remain authoritative.
    }
    return {
      hash,
      successful,
      ledger: res.ledger ?? 0,
      createdAt: isoToUnix(res.createdAt),
      sourceAccount,
      invoke,
    };
  }

  async getEvents(opts: {
    cursor?: string | null;
    startLedger?: number;
    limit?: number;
  }): Promise<{ events: ChainEvent[]; cursor: string | null; latestLedger: number }> {
    this.ensureDeployed();
    const contractIds = [this.config.escrowId, this.config.policyId].filter(Boolean);
    const params: rpc.Server.GetEventsRequest = {
      filters: [{ type: 'contract', contractIds }],
      limit: opts.limit ?? 100,
      ...(opts.cursor ? { cursor: opts.cursor } : { startLedger: opts.startLedger ?? 1 }),
    };
    let res: Awaited<ReturnType<rpc.Server['getEvents']>>;
    try {
      res = await this.server.getEvents(params);
    } catch (err) {
      const msg = (err as Error).message;
      // Cursor can expire when the retention window rolls; restart from a recent ledger.
      if (opts.cursor && /cursor|startLedger|ledger range/i.test(msg)) {
        const health = await this.health();
        return this.getEvents({ cursor: null, startLedger: Math.max(1, health.latestLedger - 10_000), limit: opts.limit });
      }
      throw upstream('RPC_UNAVAILABLE', `Failed to fetch events: ${msg}`);
    }
    const events: ChainEvent[] = [];
    for (const ev of res.events) {
      const topics = (ev.topic ?? []) as xdr.ScVal[];
      if (topics.length === 0) continue;
      let kind: string;
      try {
        kind = String(scValToNative(topics[0]));
      } catch {
        continue;
      }
      let jobId: number | null = null;
      if (topics.length > 1) {
        try {
          const t = scValToNative(topics[1]);
          if (typeof t === 'number' || typeof t === 'bigint') jobId = Number(t);
          else if (typeof t === 'string' && /^\d+$/.test(t)) jobId = Number(t);
        } catch {
          jobId = null;
        }
      }
      let data: Record<string, unknown> = {};
      try {
        const native = scValToNative(ev.value);
        data = (toJsonSafe(native) as Record<string, unknown>) ?? {};
      } catch {
        data = {};
      }
      const contractId = typeof ev.contractId === 'string' ? ev.contractId : String(ev.contractId ?? '');
      events.push({
        contractId,
        kind,
        jobId,
        ledger: ev.ledger,
        txHash: ev.txHash,
        at: isoToUnix(ev.ledgerClosedAt),
        data,
      });
    }
    return { events, cursor: res.cursor ?? null, latestLedger: res.latestLedger };
  }
}

export function policyReasonForCode(code: number): { name: string; reason: string } {
  return policyReason(code);
}

export function escrowErrorName(code: number): string {
  return ESCROW_ERRORS[code] ?? `Unknown(${code})`;
}
