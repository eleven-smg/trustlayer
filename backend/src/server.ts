import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';

import { loadConfig } from './config.js';
import { Store } from './db.js';
import { SorobanChain } from './chain.js';
import { startIndexer } from './indexer.js';
import { createJobsRouter } from './routes/jobs.js';
import { createPoliciesRouter } from './routes/policies.js';

const app = new Hono();
app.use('*', cors());

const config = loadConfig();
const chain = new SorobanChain(config);
const store = new Store(config.dbPath);

// Health endpoint
app.get('/api/health', (c) => {
  return c.json({
    status: 'ok',
    network: config.network,
    assetMode: config.assetMode,
    escrowId: config.escrowId,
    policyId: config.policyId,
    token: config.token?.name,
    hasLiveDeployment: config.hasLiveDeployment,
    ephemeralRoles: config.ephemeralRoles,
    indexerCursor: store.getMeta('indexer_cursor'),
  });
});

// Simple 402 challenge endpoint
app.get('/api/x402/data', (c) => {
  const price = BigInt(config?.x402?.price ?? '500000');
  const challenge = {
    nonce: Math.random().toString(36).substring(2, 32).padEnd(32, '0'),
    resource: config?.x402?.resource ?? '/api/x402/data',
    amount: price.toString(),
    asset: config.token?.code ?? 'TUSD',
    network: 'testnet',
    expiresAt: Math.floor(Date.now() / 1000) + (config?.x402?.challengeTtlSec ?? 600),
  };
  return c.json({ challenge });
});

// Jobs + receipts routes (shared chain/store instances)
app.route('/api', createJobsRouter({ chain, store, config }));

// Policies routes (shared chain/store/config)
app.route('/api/policies', createPoliciesRouter({ chain, store, config }));

// x402 challenge endpoint
app.get('/api/x402/challenge', (c) => {
  const price = BigInt(config?.x402?.price ?? '500000');
  const challenge = {
    nonce: Math.random().toString(36).substring(2, 32).padEnd(32, '0'),
    resource: config?.x402?.resource ?? '/api/x402/data',
    amount: price.toString(),
    asset: config.token?.code ?? 'TUSD',
    network: 'testnet',
    expiresAt: Math.floor(Date.now() / 1000) + (config?.x402?.challengeTtlSec ?? 600),
  };
  return c.json({ challenge });
});

// Catch-all
app.all('*', (c) => c.notFound());

const PORT = config.port ?? 8787;

console.log(`Starting TrustLayer API on port ${PORT}`);
console.log(`Network: ${config.network}`);
console.log(`Asset mode: ${config.assetMode}`);
console.log(`Escrow: ${config.escrowId || 'not deployed'}`);
console.log(`Policy: ${config.policyId || 'not deployed'}`);
if (config.ephemeralRoles.length > 0) {
  console.warn(`Warning: ephemeral signer roles (no key configured): ${config.ephemeralRoles.join(', ')}`);
}

const server = serve({ fetch: app.fetch, port: PORT, hostname: config.host });

// Start the event indexer after the HTTP listener is up (non-blocking).
const indexerHandle = config.hasLiveDeployment
  ? startIndexer(chain, store, config.escrowId, config.policyId)
  : null;
if (indexerHandle) {
  console.log('Event indexer started (poll interval 5000 ms)');
}

export default {
  port: PORT,
  fetch: app.fetch,
  server,
  store,
  chain,
  indexerHandle,
};
