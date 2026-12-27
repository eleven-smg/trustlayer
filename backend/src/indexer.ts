/**
 * Soroban event indexer for TrustLayer.
 *
 * Polls `getEvents` for the escrow + policy contracts, projects each event
 * into `job_events`, dedupes by (tx_hash, kind, job_id) and persists the
 * paging cursor in `meta.indexer_cursor` so a restart resumes exactly where
 * it stopped. Without a stored cursor the first poll starts from a recent
 * ledger window instead of scanning from genesis.
 */
import type { Store } from './db.js';

export const INDEXER_CURSOR_KEY = 'indexer_cursor';
/** First-run lookback window (ledgers) when no cursor is stored yet. */
export const INDEXER_LOOKBACK_LEDGERS = 50;
export const INDEXER_POLL_MS = 5000;

export interface IndexerChainEvent {
  contractId: string;
  kind: string;
  jobId: number | null;
  ledger: number;
  txHash: string;
  at: number | null;
  data: Record<string, unknown>;
}

export interface IndexerEvent extends IndexerChainEvent {}

export interface IndexerChain {
  health(): Promise<{ latestLedger: number }>;
  getEvents(opts: {
    cursor?: string | null;
    startLedger?: number;
    limit?: number;
  }): Promise<{ events: IndexerChainEvent[]; cursor: string | null; latestLedger: number }>;
}

export interface IndexOnceResult {
  inserted: number;
  skipped: number;
  cursor: string | null;
  latestLedger: number;
  startLedger: number | null;
}

export interface IndexerHandle {
  stop(): void;
  runOnce(): Promise<IndexOnceResult>;
}

/**
 * Process one batch of on-chain events. Persists the returned cursor (if any)
 * and returns how many rows were newly inserted.
 */
export async function indexOnce(
  chain: IndexerChain,
  store: Store,
  escrowId: string,
  policyId: string,
  opts: { limit?: number } = {},
): Promise<IndexOnceResult> {
  const stored = store.getMeta(INDEXER_CURSOR_KEY);
  const cursor = stored && stored.length > 0 ? stored : null;

  let startLedger: number | null = null;
  let latestLedger = 0;
  if (!cursor) {
    const health = await chain.health();
    latestLedger = health.latestLedger;
    startLedger = Math.max(1, health.latestLedger - INDEXER_LOOKBACK_LEDGERS);
  }

  const result = await chain.getEvents({
    cursor,
    startLedger: startLedger ?? undefined,
    limit: opts.limit ?? 100,
  });

  let inserted = 0;
  let skipped = 0;
  for (const ev of result.events) {
    if (ev.contractId !== escrowId && ev.contractId !== policyId) {
      skipped += 1;
      continue;
    }
    const event: IndexerEvent = {
      contractId: ev.contractId,
      kind: String(ev.kind),
      jobId: ev.jobId != null ? ev.jobId : null,
      ledger: ev.ledger,
      txHash: ev.txHash,
      at: ev.at != null ? ev.at : null,
      data: ev.data ?? {},
    };
    const wasInserted = store.addJobEvent({
      jobId: event.jobId,
      contractId: event.contractId,
      kind: event.kind,
      ledger: event.ledger,
      txHash: event.txHash,
      at: event.at,
      data: event.data,
    });
    if (wasInserted) inserted += 1;
    else skipped += 1;
  }

  const nextCursor = result.cursor ?? cursor;
  if (nextCursor) store.setMeta(INDEXER_CURSOR_KEY, nextCursor);

  return {
    inserted,
    skipped,
    cursor: nextCursor,
    latestLedger: result.latestLedger ?? latestLedger,
    startLedger,
  };
}

/**
 * Start the non-blocking poll loop. The first poll runs immediately; later
 * polls run every `intervalMs` (default 5s, so events are indexed within 6s).
 * Timers are unref'd so they never keep a CLI/test process alive.
 */
export function startIndexer(
  chain: IndexerChain,
  store: Store,
  escrowId: string,
  policyId: string,
  opts: { intervalMs?: number; limit?: number } = {},
): IndexerHandle {
  const intervalMs = opts.intervalMs ?? INDEXER_POLL_MS;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick();
    }, intervalMs);
    const unref = (timer as unknown as { unref?: () => void }).unref;
    if (typeof unref === 'function') unref.call(timer);
  };

  const tick = async (): Promise<IndexOnceResult> => {
    let last: IndexOnceResult = { inserted: 0, skipped: 0, cursor: null, latestLedger: 0, startLedger: null };
    try {
      last = await indexOnce(chain, store, escrowId, policyId, { limit: opts.limit });
    } catch (err) {
      console.error(`[indexer] poll failed: ${(err as Error).message}`);
    }
    schedule();
    return last;
  };

  const runOnce = async () => indexOnce(chain, store, escrowId, policyId, { limit: opts.limit });

  // Kick off asynchronously so startIndexer never blocks server boot.
  void tick();

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    runOnce,
  };
}
