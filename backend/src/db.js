// Database schema and setup for TrustLayer backend.
// Uses Node 24 built-in sqlite: sqlite:filename for persistent DB, sqlite:memory for temp.

import Database from 'better-sqlite3';

// Ensure the data directory exists and return a ready-to-use Database object.
export function ensureDataDir(dbPath) {
  if (dbPath === ':memory:') return new Database(dbPath);
  const dir = require('path').dirname(dbPath);
  require('fs').mkdirSync(dir, { recursive: true });
  return new Database(dbPath);
}

// ---------------------------------------------------------------- schema

export const SCHEMA = `
  -- Jobs table (mirrors escrow contract state)
  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY,
    buyer TEXT NOT NULL,
    seller TEXT NOT NULL,
    token TEXT NOT NULL,
    amount INTEGER NOT NULL,
    deadline INTEGER NOT NULL,
    challenge_window INTEGER NOT NULL,
    arbiter TEXT NOT NULL,
    spec_hash TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'created',
    created_at INTEGER NOT NULL,
    funded_at INTEGER,
    delivered_at INTEGER,
    resolved_at INTEGER,
    delivery_hash TEXT,
    receipt_hash TEXT,
    dispute_reason_hash TEXT,
    buyer_refund_bps INTEGER DEFAULT 0,
    escrow_contract_id TEXT
  );

  -- Indexes for common query patterns
  CREATE INDEX IF NOT EXISTS idx_jobs_buyer ON buyers(buyer);
  CREATE INDEX IF NOT EXISTS idx_jobs_seller ON sellers(seller);
  CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state);
  CREATE INDEX IF NOT EXISTS idx_jobs_token ON jobs(token);

  -- Signers table
  CREATE TABLE IF NOT EXISTS signers (
    role TEXT PRIMARY KEY,
    public_key TEXT NOT NULL,
    secret_key TEXT,
    is_ephemeral INTEGER DEFAULT 0
  );

  -- Deployment config table
  CREATE TABLE IF NOT EXISTS deployment_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

export function initDB(dbPath) {
  const db = ensureDataDir(dbPath);
  db.exec(SCHEMA);

  // Insert default config values
  const insertConfig = db.prepare(
    'INSERT OR IGNORE INTO deployment_config (key, value) VALUES (?, ?)'
  );
  insertConfig.run('asset_mode', 'demo');
  insertConfig.run('challenge_window_sec', '300');
  insertConfig.run('deadline_sec', '3600');

  return db;
}

export default initDB;