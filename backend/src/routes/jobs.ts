import { Hono } from 'hono';
import { SorobanChain } from '../chain.js';
import { Store } from '../db.js';
import { Keypair } from '@stellar/stellar-sdk';
import { loadConfig } from '../config.js';

const router = new Hono();

// Load config
const config = loadConfig();

// Initialize services
const chain = new SorobanChain(config);

// Initialize store
const store = new Store(config.dbPath ?? './backend/data/trustlayer.db');

// Health check
router.get('/', (c) => {
  return c.json({
    status: 'ok',
    network: chain.network,
    escrowId: chain.escrowId,
    policyId: chain.policyId,
    token: config.token?.name,
  });
});

// Create job
router.post('/jobs', async (c) => {
  try {
    const input = await c.req.json();

    // Validate required fields
    if (!input.buyer || !input.seller || !input.token || !input.amount || !input.deadline || !input.challengeWindow || !input.arbiter || !input.specHash) {
      return c.json({ error: 'Missing required fields' }, 400);
    }

    // Create job on-chain
    const result = await chain.createJob({
      buyer: input.buyer,
      seller: input.seller,
      token: input.token,
      amount: BigInt(input.amount),
      deadline: input.deadline,
      challengeWindow: input.challengeWindow,
      arbiter: input.arbiter,
      specHash: Buffer.from(input.specHash, 'hex'),
    });

    // Store locally
    store.upsertJob({
      id: 1,
      buyer: input.buyer,
      seller: input.seller,
      token: input.token,
      amount: input.amount,
      deadline: input.deadline,
      challengeWindow: input.challengeWindow,
      arbiter: input.arbiter,
      specHash: input.specHash,
      spec: null,
      state: 'Created' as const,
      createdAt: Math.floor(Date.now() / 1000),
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
      tx: {},
      label: null,
      seeded: false,
      updatedAt: Math.floor(Date.now() / 1000),
    });

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Get job
router.get('/jobs/:id', (c) => {
  const id = parseInt(c.req.param('id'), 10);
  const job = store.getJob(id);
  if (!job) {
    return c.json({ error: 'Job not found' }, 404);
  }
  return c.json({ success: true, job });
});

// List jobs
router.get('/jobs', (c) => {
  const jobs = store.listJobs();
  return c.json({ success: true, jobs });
});

// Fund job
router.post('/jobs/:id/fund', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ error: 'Job not found' }, 404);
    }

    const result = await chain.fund(job.id);
    store.updateJobTx(id, 'fund', result.hash);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Deliver job
router.post('/jobs/:id/deliver', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ error: 'Job not found' }, 404);
    }

    const result = await chain.deliver(job.id, new Uint8Array(32), new Uint8Array(32));
    store.updateJobTx(id, 'deliver', result.hash);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Approve job
router.post('/jobs/:id/approve', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ error: 'Job not found' }, 404);
    }

    const result = await chain.approve(job.id);
    store.updateJobTx(id, 'approve', result.hash);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Auto-release job
router.post('/jobs/:id/auto-release', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ error: 'Job not found' }, 404);
    }

    const result = await chain.autoRelease(job.id);
    store.updateJobTx(id, 'autoRelease', result.hash);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Dispute job
router.post('/jobs/:id/dispute', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ error: 'Job not found' }, 404);
    }

    const result = await chain.dispute(job.id, new Uint8Array(32));
    store.updateJobTx(id, 'dispute', result.hash);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Resolve job
router.post('/jobs/:id/resolve', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ error: 'Job not found' }, 404);
    }

    const result = await chain.resolve(job.id, 100);
    store.updateJobTx(id, 'resolve', result.hash);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Cancel job
router.post('/jobs/:id/cancel', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ error: 'Job not found' }, 404);
    }

    const result = await chain.cancel(job.id);
    store.updateJobTx(id, 'cancel', result.hash);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Expire job
router.post('/jobs/:id/expire', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const job = store.getJob(id);
    if (!job) {
      return c.json({ error: 'Job not found' }, 404);
    }

    const result = await chain.expire(job.id);
    store.updateJobTx(id, 'expire', result.hash);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Timeline endpoint
router.get('/jobs/:id/timeline', (c) => {
  const id = parseInt(c.req.param('id'), 10);
  const job = store.getJob(id);
  if (!job) {
    return c.json({ error: 'Job not found' }, 404);
  }
  const events = store.listJobEvents(id);
  return c.json({
    success: true,
    jobId: id,
    timeline: events.map((e: any) => ({
      kind: e.kind,
      ledger: e.ledger,
      txHash: e.txHash,
      at: e.at,
      data: e.data,
    })),
  });
});

// CSV export endpoint
router.get('/jobs/:id/receipts.csv', (c) => {
  const id = parseInt(c.req.param('id'), 10);
  const job = store.getJob(id);
  if (!job) {
    return c.json({ error: 'Job not found' }, 404);
  }
  const events = store.listJobEvents(id);
  
  // CSV header
  const headers = ['jobId', 'kind', 'ledger', 'txHash', 'at', 'data'];
  const rows = [headers];
  
  // CSV rows
  for (const event of events) {
    const dataStr = JSON.stringify(event.data).replace(/"/, '""'); // escape quotes
    const row = [
      String(event.jobId),
      String(event.kind),
      String(event.ledger),
      String(event.txHash),
      String(event.at),
      dataStr
    ];
    rows.push(row);
  }
  
  // Generate CSV content
  const csvContent = rows.map(row => row.map(cell => cell.replace(/\n/g, ' ')).join(',')).join('\n');
  
  return c.body(csvContent, {
    headers: {
      'Content-Disposition': `attachment; filename="job-${id}-receipts.csv"`,
      'Content-Type': 'text/csv',
    },
  });
});

export default router;