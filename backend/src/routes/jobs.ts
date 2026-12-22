import { Router, Request, Response } from 'express';
import { SorobanChain } from '../chain.js';
import { Store } from '../db.js';
import { 
  JOB_STATES, 
  TERMINAL_STATES, 
  ESCROW_ERRORS, 
  POLICY_CODES, 
  policyReason, 
  formatUnits, 
  parseUnits, 
  applyBps, 
  ESCROW_ERRORS as ESCROW_ERRORS_DOMAIN 
} from '../domain.js';
import { contractErrorInfo, decodeHostError } from '../errors.js';
import { 
  createJobSchema, 
  fundJobSchema, 
  deliverJobSchema, 
  approveJobSchema, 
  disputeJobSchema, 
  resolveJobSchema, 
  cancelJobSchema, 
  expireJobSchema 
} from '../schemas.js' || {};

// Initialize services
const store = new Store(':memory:');
const chain = new SorobanChain({
  network: 'testnet',
  networkPassphrase: 'Test SDF Network ; September 2015',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  explorerBase: 'https://stellar.expert/explorer/testnet',
  escrowId: '',
  policyId: '',
  signers: {
    buyer: Keypair.random(),
    seller: Keypair.random(),
    arbiter: Keypair.random(),
    owner: Keypair.random(),
    deployer: Keypair.random(),
  } as any,
  ephemeralRoles: ['buyer', 'seller', 'arbiter', 'owner', 'deployer'],
  usingCommittedDemoKeys: false,
});

const router = Router();

// Health check
router.get('/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    network: chain.network,
    escrowId: chain.escrowId,
    policyId: chain.policyId,
  });
});

// Create job
router.post('/jobs', async (req: Request, res: Response) => {
  try {
    const input = req.body;
    // Validate required fields
    if (!input.buyer || !input.seller || !input.token || !input.amount || !input.deadline || !input.challengeWindow || !input.arbiter || !input.specHash) {
      return res.status(400).json({ error: 'Missing required fields' });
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
    const jobId = Math.floor(Math.random() * 100000);
    store.upsertJob({
      id: jobId,
      buyer: input.buyer,
      seller: input.seller,
      token: input.token,
      amount: String(input.amount),
      deadline: input.deadline,
      challengeWindow: input.challengeWindow,
      arbiter: input.arbiter,
      specHash: input.specHash,
      state: 'Created',
      createdAt: Math.floor(Date.now() / 1000),
      fundedAt: 0,
      deliveredAt: 0,
      resolvedAt: 0,
      deliveryHash: null,
      receiptHash: null,
      disputeReasonHash: null,
      buyerRefundBps: 0,
      buyerRefund: null,
      sellerPayout: null,
      tx: {},
      label: null,
      seeded: false,
      updatedAt: Math.floor(Date.now() / 1000),
    });

    res.json({ success: true, jobId, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    const code = decodeHostError(err.message)?.code || 'UNKNOWN';
    res.status(400).json({ error: ESCROW_ERRORS_DOMAIN[Number(code)] || err.message });
  }
});

// Fund job
router.post('/jobs/:id/fund', async (req: Request, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    const result = await chain.fund(jobId);
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Deliver job
router.post('/jobs/:id/deliver', async (req: Request, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    const { deliveryHash, receiptHash } = req.body;
    const result = await chain.deliver(jobId, Buffer.from(deliveryHash, 'hex'), Buffer.from(receiptHash, 'hex'));
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Approve job
router.post('/jobs/:id/approve', async (req: Request, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    const result = await chain.approve(jobId);
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Auto-release job
router.post('/jobs/:id/auto-release', async (req: Request, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    const result = await chain.autoRelease(jobId);
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Dispute job
router.post('/jobs/:id/dispute', async (req: Request, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    const { reasonHash } = req.body;
    const result = await chain.dispute(jobId, Buffer.from(reasonHash, 'hex'));
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Resolve job
router.post('/jobs/:id/resolve', async (req: Request, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    const { buyerRefundBps } = req.body;
    const result = await chain.resolve(jobId, buyerRefundBps);
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Cancel job
router.post('/jobs/:id/cancel', async (req: Request, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    const result = await chain.cancel(jobId);
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Expire job
router.post('/jobs/:id/expire', async (req: Request, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    const result = await chain.expire(jobId);
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;