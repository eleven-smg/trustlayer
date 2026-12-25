import { SorobanChain } from './chain.js';
import { Store } from './db.js';
import { loadConfig } from './config.js';

export interface IndexerEvent {
  contractId: string;
  kind: string;
  jobId: number | null;
  ledger: number;
  txHash: string;
  at: number | null;
  data: Record<string, unknown>;
}

export interface IndexerCursor {
  cursor: string | null;
  latestLedger: number;
}

export async function startIndexer(
  chain: SorobanChain,
  store: Store,
  escrowId: string,
  policyId: string
): Promise<void> {
  let cursor: string | null = null;
  const LIMIT = 100;

  async function indexEvents(): Promise<void> {
    try {
      const result = await chain.getEvents({
        cursor: cursor,
        startLedger: cursor ? undefined : 1,
        limit: LIMIT,
      });

      // Process events
      for (const ev of result.events) {
        // Only process escrow and policy contract events
        if (ev.contractId !== escrowId && ev.contractId !== policyId) {
          continue;
        }

        const event: IndexerEvent = {
          contractId: ev.contractId,
          kind: String(ev.kind),
          jobId: ev.jobId != null ? ev.jobId : null,
          ledger: ev.ledger,
          txHash: ev.txHash,
          at: ev.at,
          data: ev.data ?? {} as Record<string, unknown>,
        };

        // Store the event via Store API
        store.addJobEvent({
          jobId: event.jobId,
          kind: event.kind,
          ledger: event.ledger,
          txHash: event.txHash,
          at: event.at,
          data: event.data,
          contractId: event.contractId,
        });
      }

      // Update cursor
      cursor = result.cursor ?? null;

      // Index events within 6s - schedule next indexation
      setTimeout(indexEvents, 5000);
    } catch (err) {
      console.error('Indexer error:', err);
      // Retry on error
      setTimeout(indexEvents, 10000);
    }
  }

  // Start the indexer
  await indexEvents();
}