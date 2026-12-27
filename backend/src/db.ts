/**
 * SQLite projection of TrustLayer state (Node 24 built-in `node:sqlite`, no native deps).
 * The chain is the source of truth for job/policy state; this store holds the
 * indexed event timeline, orchestration metadata, off-chain deliverables and receipts.
 */
import { DatabaseSync } from 'node:sqlite';
import { ensureDataDir } from './config.js';
import type { JobState } from './domain.js';

export interface JobTxHashes {
  create?: string;
  fund?: string;
  deliver?: string;
  approve?: string;
  autoRelease?: string;
  dispute?: string;
  resolve?: string;
  cancel?: string;
  expire?: string;
}

export interface JobRow {
  id: number;
  buyer: string;
  seller: string;
  token: string;
  amount: string;
  deadline: number;
  challengeWindow: number;
  arbiter: string;
  specHash: string;
  spec: string | null;
  state: JobState;
  createdAt: number;
  fundedAt: number;
  deliveredAt: number;
  resolvedAt: number;
  deliveryHash: string | null;
  receiptHash: string | null;
  disputeReasonHash: string | null;
  disputeReason: string | null;
  buyerRefundBps: number;
  buyerRefund: string | null;
  sellerPayout: string | null;
  tx: JobTxHashes;
  label: string | null;
  seeded: boolean;
  updatedAt: number;
}

export interface JobEventRow {
  id: number;
  jobId: number | null;
  contractId: string | null;
  kind: string;
  ledger: number | null;
  txHash: string | null;
  at: number | null;
  data: Record<string, unknown>;
}

export interface DeliverableRow {
  jobId: number;
  payload: string;
  payloadFormat: 'text' | 'json';
  deliveryHash: string;
  receipt: Record<string, unknown>;
  verifiedPayloadHash: boolean;
  createdAt: number;
}

export interface ReceiptRow {
  id: string;
  kind: 'escrow' | 'x402';
  jobId: number | null;
  resource: string | null;
  payer: string;
  payee: string;
  amount: string;
  token: string;
  payloadHash: string | null;
  receiptHash: string;
  signature: string | null;
  signer: string | null;
  canonical: string | null;
  receiptJson: string | null;
  txHash: string | null;
  verified: boolean;
  createdAt: number;
}

export interface PolicyRow {
  agent: string;
  owner: string;
  token: string;
  perTxCap: string;
  dailyCap: string;
  allowlistOnly: boolean;
  paused: boolean;
  spentToday: string;
  dayStart: number;
  totalSpent: string;
  totalTxs: number;
  updatedAt: number;
}

export interface X402ChallengeRow {
  nonce: string;
  resource: string;
  amount: string;
  payTo: string;
  asset: string;
  network: string;
  expiresAt: number;
  usedAt: number | null;
  createdAt: number;
}

export interface X402PaymentRow {
  txHash: string;
  nonce: string;
  resource: string;
  payer: string;
  payee: string;
  amount: string;
  ledger: number;
  createdAt: number;
}

function parseTxJson(raw: unknown): JobTxHashes {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    return JSON.parse(raw) as JobTxHashes;
  } catch {
    return {};
  }
}

function mapJob(r: Record<string, unknown>): JobRow {
  return {
    id: Number(r.id),
    buyer: String(r.buyer),
    seller: String(r.seller),
    token: String(r.token),
    amount: String(r.amount),
    deadline: Number(r.deadline),
    challengeWindow: Number(r.challenge_window),
    arbiter: String(r.arbiter),
    specHash: String(r.spec_hash),
    spec: (r.spec as string | null) ?? null,
    state: String(r.state) as JobState,
    createdAt: Number(r.created_at),
    fundedAt: Number(r.funded_at),
    deliveredAt: Number(r.delivered_at),
    resolvedAt: Number(r.resolved_at),
    deliveryHash: (r.delivery_hash as string | null) ?? null,
    receiptHash: (r.receipt_hash as string | null) ?? null,
    disputeReasonHash: (r.dispute_reason_hash as string | null) ?? null,
    disputeReason: (r.dispute_reason as string | null) ?? null,
    buyerRefundBps: Number(r.buyer_refund_bps),
    buyerRefund: (r.buyer_refund as string | null) ?? null,
    sellerPayout: (r.seller_payout as string | null) ?? null,
    tx: parseTxJson(r.tx_json),
    label: (r.label as string | null) ?? null,
    seeded: Number(r.seeded) === 1,
    updatedAt: Number(r.updated_at),
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  buyer TEXT NOT NULL,
  seller TEXT NOT NULL,
  token TEXT NOT NULL,
  amount TEXT NOT NULL,
  deadline INTEGER NOT NULL,
  challenge_window INTEGER NOT NULL,
  arbiter TEXT NOT NULL,
  spec_hash TEXT NOT NULL,
  spec TEXT,
  state TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  funded_at INTEGER NOT NULL DEFAULT 0,
  delivered_at INTEGER NOT NULL DEFAULT 0,
  resolved_at INTEGER NOT NULL DEFAULT 0,
  delivery_hash TEXT,
  receipt_hash TEXT,
  dispute_reason_hash TEXT,
  dispute_reason TEXT,
  buyer_refund_bps INTEGER NOT NULL DEFAULT 0,
  buyer_refund TEXT,
  seller_payout TEXT,
  tx_json TEXT NOT NULL DEFAULT '{}',
  label TEXT,
  seeded INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER,
  contract_id TEXT,
  kind TEXT NOT NULL,
  ledger INTEGER,
  tx_hash TEXT,
  at INTEGER,
  data_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE(job_id, kind, tx_hash)
);

CREATE TABLE IF NOT EXISTS deliverables (
  job_id INTEGER PRIMARY KEY,
  payload TEXT NOT NULL,
  payload_format TEXT NOT NULL DEFAULT 'text',
  delivery_hash TEXT NOT NULL,
  receipt_json TEXT NOT NULL,
  verified_payload_hash INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  job_id INTEGER,
  resource TEXT,
  payer TEXT NOT NULL,
  payee TEXT NOT NULL,
  amount TEXT NOT NULL,
  token TEXT NOT NULL,
  payload_hash TEXT,
  receipt_hash TEXT NOT NULL,
  signature TEXT,
  signer TEXT,
  canonical TEXT,
  receipt_json TEXT,
  tx_hash TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS policies (
  agent TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  token TEXT NOT NULL,
  per_tx_cap TEXT NOT NULL,
  daily_cap TEXT NOT NULL,
  allowlist_only INTEGER NOT NULL DEFAULT 0,
  paused INTEGER NOT NULL DEFAULT 0,
  spent_today TEXT NOT NULL DEFAULT '0',
  day_start INTEGER NOT NULL DEFAULT 0,
  total_spent TEXT NOT NULL DEFAULT '0',
  total_txs INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS policy_sellers (
  agent TEXT NOT NULL,
  seller TEXT NOT NULL,
  allowed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (agent, seller)
);

CREATE TABLE IF NOT EXISTS x402_challenges (
  nonce TEXT PRIMARY KEY,
  resource TEXT NOT NULL,
  amount TEXT NOT NULL,
  pay_to TEXT NOT NULL,
  asset TEXT NOT NULL,
  network TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS x402_payments (
  tx_hash TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  resource TEXT NOT NULL,
  payer TEXT NOT NULL,
  payee TEXT NOT NULL,
  amount TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
`;

export class Store {
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') ensureDataDir(dbPath);
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
    // NULL job_id values (policy events) bypass UNIQUE(job_id, kind, tx_hash),
    // so dedupe on an expression index instead. Collapse any legacy duplicates first.
    const hasIndex = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'uq_job_events_tx'")
      .get() as { name: string } | undefined;
    if (!hasIndex) {
      this.db.exec(
        `DELETE FROM job_events WHERE id NOT IN (
           SELECT MIN(id) FROM job_events GROUP BY tx_hash, kind, IFNULL(job_id, -1)
         );`,
      );
      this.db.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_job_events_tx ON job_events(tx_hash, kind, IFNULL(job_id, -1));',
      );
    }
  }

  close(): void {
    this.db.close();
  }

  // ------------------------------------------------------------------ meta

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  // ------------------------------------------------------------------ jobs

  upsertJob(job: JobRow): void {
    this.db
      .prepare(
        `INSERT INTO jobs (id, buyer, seller, token, amount, deadline, challenge_window, arbiter, spec_hash, spec, state,
            created_at, funded_at, delivered_at, resolved_at, delivery_hash, receipt_hash, dispute_reason_hash, dispute_reason,
            buyer_refund_bps, buyer_refund, seller_payout, tx_json, label, seeded, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
            buyer = excluded.buyer, seller = excluded.seller, token = excluded.token, amount = excluded.amount,
            deadline = excluded.deadline, challenge_window = excluded.challenge_window, arbiter = excluded.arbiter,
            spec_hash = excluded.spec_hash,
            spec = COALESCE(excluded.spec, jobs.spec),
            state = excluded.state, created_at = excluded.created_at, funded_at = excluded.funded_at,
            delivered_at = excluded.delivered_at, resolved_at = excluded.resolved_at,
            delivery_hash = excluded.delivery_hash, receipt_hash = excluded.receipt_hash,
            dispute_reason_hash = excluded.dispute_reason_hash,
            dispute_reason = COALESCE(excluded.dispute_reason, jobs.dispute_reason),
            buyer_refund_bps = excluded.buyer_refund_bps,
            buyer_refund = COALESCE(excluded.buyer_refund, jobs.buyer_refund),
            seller_payout = COALESCE(excluded.seller_payout, jobs.seller_payout),
            tx_json = excluded.tx_json,
            label = COALESCE(excluded.label, jobs.label),
            seeded = excluded.seeded,
            updated_at = excluded.updated_at`,
      )
      .run(
        job.id,
        job.buyer,
        job.seller,
        job.token,
        job.amount,
        job.deadline,
        job.challengeWindow,
        job.arbiter,
        job.specHash,
        job.spec,
        job.state,
        job.createdAt,
        job.fundedAt,
        job.deliveredAt,
        job.resolvedAt,
        job.deliveryHash,
        job.receiptHash,
        job.disputeReasonHash,
        job.disputeReason,
        job.buyerRefundBps,
        job.buyerRefund,
        job.sellerPayout,
        JSON.stringify(job.tx),
        job.label,
        job.seeded ? 1 : 0,
        job.updatedAt,
      );
  }

  getJob(id: number): JobRow | null {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? mapJob(row) : null;
  }

  listJobs(): JobRow[] {
    return (this.db.prepare('SELECT * FROM jobs ORDER BY id ASC').all() as Record<string, unknown>[]).map(mapJob);
  }

  updateJobTx(id: number, key: keyof JobTxHashes, hash: string): void {
    const job = this.getJob(id);
    if (!job) return;
    job.tx[key] = hash;
    job.updatedAt = Math.floor(Date.now() / 1000);
    this.db
      .prepare('UPDATE jobs SET tx_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(job.tx), job.updatedAt, id);
  }

  updateJobMeta(id: number, patch: { spec?: string; label?: string; seeded?: boolean; disputeReason?: string }): void {
    const job = this.getJob(id);
    if (!job) return;
    if (patch.spec !== undefined) job.spec = patch.spec;
    if (patch.label !== undefined) job.label = patch.label;
    if (patch.seeded !== undefined) job.seeded = patch.seeded;
    if (patch.disputeReason !== undefined) job.disputeReason = patch.disputeReason;
    job.updatedAt = Math.floor(Date.now() / 1000);
    this.upsertJob(job);
  }

  deleteAllData(): void {
    this.db.exec(
      'DELETE FROM job_events; DELETE FROM deliverables; DELETE FROM receipts; DELETE FROM jobs; DELETE FROM policies; DELETE FROM policy_sellers; DELETE FROM x402_payments; DELETE FROM x402_challenges; DELETE FROM meta WHERE key LIKE \'seed%\';',
    );
  }

  // ---------------------------------------------------------------- events

  addJobEvent(e: Omit<JobEventRow, 'id'>): boolean {
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO job_events (job_id, contract_id, kind, ledger, tx_hash, at, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(e.jobId, e.contractId, e.kind, e.ledger, e.txHash, e.at, JSON.stringify(e.data));
    return Number(res.changes) > 0;
  }

  listJobEvents(jobId?: number): JobEventRow[] {
    const rows = (
      jobId === undefined
        ? this.db.prepare('SELECT * FROM job_events ORDER BY id ASC').all()
        : this.db.prepare('SELECT * FROM job_events WHERE job_id = ? ORDER BY id ASC').all(jobId)
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      jobId: r.job_id == null ? null : Number(r.job_id),
      contractId: (r.contract_id as string | null) ?? null,
      kind: String(r.kind),
      ledger: r.ledger == null ? null : Number(r.ledger),
      txHash: (r.tx_hash as string | null) ?? null,
      at: r.at == null ? null : Number(r.at),
      data: JSON.parse(String(r.data_json || '{}')) as Record<string, unknown>,
    }));
  }

  // ----------------------------------------------------------- deliverables

  saveDeliverable(d: DeliverableRow): void {
    this.db
      .prepare(
        `INSERT INTO deliverables (job_id, payload, payload_format, delivery_hash, receipt_json, verified_payload_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(job_id) DO UPDATE SET payload = excluded.payload, payload_format = excluded.payload_format,
           delivery_hash = excluded.delivery_hash, receipt_json = excluded.receipt_json,
           verified_payload_hash = excluded.verified_payload_hash, created_at = excluded.created_at`,
      )
      .run(d.jobId, d.payload, d.payloadFormat, d.deliveryHash, JSON.stringify(d.receipt), d.verifiedPayloadHash ? 1 : 0, d.createdAt);
  }

  getDeliverable(jobId: number): DeliverableRow | null {
    const r = this.db.prepare('SELECT * FROM deliverables WHERE job_id = ?').get(jobId) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      jobId: Number(r.job_id),
      payload: String(r.payload),
      payloadFormat: r.payload_format === 'json' ? 'json' : 'text',
      deliveryHash: String(r.delivery_hash),
      receipt: JSON.parse(String(r.receipt_json)) as Record<string, unknown>,
      verifiedPayloadHash: Number(r.verified_payload_hash) === 1,
      createdAt: Number(r.created_at),
    };
  }

  // -------------------------------------------------------------- receipts

  addReceipt(r: ReceiptRow): void {
    this.db
      .prepare(
        `INSERT INTO receipts (id, kind, job_id, resource, payer, payee, amount, token, payload_hash, receipt_hash, signature,
            signer, canonical, receipt_json, tx_hash, verified, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET tx_hash = excluded.tx_hash, verified = excluded.verified, receipt_hash = excluded.receipt_hash,
            signature = excluded.signature, signer = excluded.signer, canonical = excluded.canonical, receipt_json = excluded.receipt_json`,
      )
      .run(
        r.id,
        r.kind,
        r.jobId,
        r.resource,
        r.payer,
        r.payee,
        r.amount,
        r.token,
        r.payloadHash,
        r.receiptHash,
        r.signature,
        r.signer,
        r.canonical,
        r.receiptJson,
        r.txHash,
        r.verified ? 1 : 0,
        r.createdAt,
      );
  }

  listReceipts(kind?: 'escrow' | 'x402'): ReceiptRow[] {
    const rows = (
      kind
        ? this.db.prepare('SELECT * FROM receipts WHERE kind = ? ORDER BY created_at DESC, id DESC').all(kind)
        : this.db.prepare('SELECT * FROM receipts ORDER BY created_at DESC, id DESC').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => this.mapReceipt(r));
  }

  listReceiptsForJob(jobId: number): ReceiptRow[] {
    const rows = this.db
      .prepare('SELECT * FROM receipts WHERE job_id = ? ORDER BY rowid ASC')
      .all(jobId) as Record<string, unknown>[];
    return rows.map((r) => this.mapReceipt(r));
  }

  getReceipt(id: string): ReceiptRow | null {
    const r = this.db.prepare('SELECT * FROM receipts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? this.mapReceipt(r) : null;
  }

  private mapReceipt(r: Record<string, unknown>): ReceiptRow {
    return {
      id: String(r.id),
      kind: r.kind === 'x402' ? 'x402' : 'escrow',
      jobId: r.job_id == null ? null : Number(r.job_id),
      resource: (r.resource as string | null) ?? null,
      payer: String(r.payer),
      payee: String(r.payee),
      amount: String(r.amount),
      token: String(r.token),
      payloadHash: (r.payload_hash as string | null) ?? null,
      receiptHash: String(r.receipt_hash),
      signature: (r.signature as string | null) ?? null,
      signer: (r.signer as string | null) ?? null,
      canonical: (r.canonical as string | null) ?? null,
      receiptJson: (r.receipt_json as string | null) ?? null,
      txHash: (r.tx_hash as string | null) ?? null,
      verified: Number(r.verified) === 1,
      createdAt: Number(r.created_at),
    };
  }

  // -------------------------------------------------------------- policies

  upsertPolicy(p: PolicyRow): void {
    this.db
      .prepare(
        `INSERT INTO policies (agent, owner, token, per_tx_cap, daily_cap, allowlist_only, paused, spent_today, day_start,
            total_spent, total_txs, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(agent) DO UPDATE SET owner = excluded.owner, token = excluded.token, per_tx_cap = excluded.per_tx_cap,
            daily_cap = excluded.daily_cap, allowlist_only = excluded.allowlist_only, paused = excluded.paused,
            spent_today = excluded.spent_today, day_start = excluded.day_start, total_spent = excluded.total_spent,
            total_txs = excluded.total_txs, updated_at = excluded.updated_at`,
      )
      .run(
        p.agent,
        p.owner,
        p.token,
        p.perTxCap,
        p.dailyCap,
        p.allowlistOnly ? 1 : 0,
        p.paused ? 1 : 0,
        p.spentToday,
        p.dayStart,
        p.totalSpent,
        p.totalTxs,
        p.updatedAt,
      );
  }

  getPolicy(agent: string): PolicyRow | null {
    const r = this.db.prepare('SELECT * FROM policies WHERE agent = ?').get(agent) as Record<string, unknown> | undefined;
    return r ? this.mapPolicy(r) : null;
  }

  listPolicies(): PolicyRow[] {
    return (this.db.prepare('SELECT * FROM policies ORDER BY updated_at DESC').all() as Record<string, unknown>[]).map((r) =>
      this.mapPolicy(r),
    );
  }

  private mapPolicy(r: Record<string, unknown>): PolicyRow {
    return {
      agent: String(r.agent),
      owner: String(r.owner),
      token: String(r.token),
      perTxCap: String(r.per_tx_cap),
      dailyCap: String(r.daily_cap),
      allowlistOnly: Number(r.allowlist_only) === 1,
      paused: Number(r.paused) === 1,
      spentToday: String(r.spent_today),
      dayStart: Number(r.day_start),
      totalSpent: String(r.total_spent),
      totalTxs: Number(r.total_txs),
      updatedAt: Number(r.updated_at),
    };
  }

  setPolicySeller(agent: string, seller: string, allowed: boolean, updatedAt: number): void {
    if (allowed) {
      this.db
        .prepare(
          `INSERT INTO policy_sellers (agent, seller, allowed, updated_at) VALUES (?, ?, 1, ?)
           ON CONFLICT(agent, seller) DO UPDATE SET allowed = 1, updated_at = excluded.updated_at`,
        )
        .run(agent, seller, updatedAt);
    } else {
      this.db
        .prepare(
          `INSERT INTO policy_sellers (agent, seller, allowed, updated_at) VALUES (?, ?, 0, ?)
           ON CONFLICT(agent, seller) DO UPDATE SET allowed = 0, updated_at = excluded.updated_at`,
        )
        .run(agent, seller, updatedAt);
    }
  }

  listPolicySellers(agent: string): { seller: string; allowed: boolean; updatedAt: number }[] {
    const rows = this.db.prepare('SELECT * FROM policy_sellers WHERE agent = ? ORDER BY seller ASC').all(agent) as Record<
      string,
      unknown
    >[];
    return rows.map((r) => ({ seller: String(r.seller), allowed: Number(r.allowed) === 1, updatedAt: Number(r.updated_at) }));
  }

  // ------------------------------------------------------------------ x402

  addX402Challenge(c: X402ChallengeRow): void {
    this.db
      .prepare(
        `INSERT INTO x402_challenges (nonce, resource, amount, pay_to, asset, network, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(c.nonce, c.resource, c.amount, c.payTo, c.asset, c.network, c.expiresAt, c.createdAt);
  }

  getX402Challenge(nonce: string): X402ChallengeRow | null {
    const r = this.db.prepare('SELECT * FROM x402_challenges WHERE nonce = ?').get(nonce) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      nonce: String(r.nonce),
      resource: String(r.resource),
      amount: String(r.amount),
      payTo: String(r.pay_to),
      asset: String(r.asset),
      network: String(r.network),
      expiresAt: Number(r.expires_at),
      usedAt: r.used_at == null ? null : Number(r.used_at),
      createdAt: Number(r.created_at),
    };
  }

  markX402ChallengeUsed(nonce: string, usedAt: number): void {
    this.db.prepare('UPDATE x402_challenges SET used_at = ? WHERE nonce = ?').run(usedAt, nonce);
  }

  /** Returns false if this tx hash was already consumed (replay). */
  addX402Payment(p: X402PaymentRow): boolean {
    try {
      this.db
        .prepare(
          `INSERT INTO x402_payments (tx_hash, nonce, resource, payer, payee, amount, ledger, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(p.txHash, p.nonce, p.resource, p.payer, p.payee, p.amount, p.ledger, p.createdAt);
      return true;
    } catch {
      return false;
    }
  }

  getX402Payment(txHash: string): X402PaymentRow | null {
    const r = this.db.prepare('SELECT * FROM x402_payments WHERE tx_hash = ?').get(txHash) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      txHash: String(r.tx_hash),
      nonce: String(r.nonce),
      resource: String(r.resource),
      payer: String(r.payer),
      payee: String(r.payee),
      amount: String(r.amount),
      ledger: Number(r.ledger),
      createdAt: Number(r.created_at),
    };
  }
}
