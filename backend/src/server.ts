import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';

import { loadConfig } from './config.js';
import { Store } from './db.js';
import { SorobanChain } from './chain.js';
import { startIndexer } from './indexer.js';
import { createJobsRouter } from './routes/jobs.js';
import { createPoliciesRouter } from './routes/policies.js';
import { createX402Router } from './routes/x402.js';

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
    roles: {
      owner: chain.publicKey('owner'),
      buyer: chain.publicKey('buyer'),
      seller: chain.publicKey('seller'),
      arbiter: chain.publicKey('arbiter'),
    },
  });
});

// Jobs + receipts routes (shared chain/store instances)
app.route('/api', createJobsRouter({ chain, store, config }));

// Policies routes (shared chain/store/config)
app.route('/api/policies', createPoliciesRouter({ chain, store, config }));

// x402 paywall routes (real 402 -> pay -> 200 flow with replay guard)
app.route('/api', createX402Router({ chain, store, config }));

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
