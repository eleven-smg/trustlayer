import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';

import { loadConfig } from './config.js';

const app = new Hono();

// Load config
const config = loadConfig();

// Health endpoint
app.get('/api/health', (c) => {
  return c.json({
    status: 'ok',
    network: config.network,
    assetMode: config.assetMode,
    escrowId: config.escrowId,
    policyId: config.policyId,
    token: config.token?.name,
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

// Jobs routes
import jobsRouter from './routes/jobs.js';
app.route('/api', jobsRouter);

// Policies routes
import policiesRouter from './routes/policies.js';
app.route('/api', policiesRouter);

// x402 routes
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

const server = serve({ fetch: app.fetch, port: PORT, hostname: config.host });

export default {
  port: PORT,
  fetch: app.fetch,
};