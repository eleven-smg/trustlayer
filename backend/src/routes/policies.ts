import { Router, Request, Response } from 'express';
import { SorobanChain } from '../chain.js';
import { Store } from '../db.js';
import { 
  JOB_STATES, 
  ESCROW_ERRORS, 
  POLICY_CODES, 
  policyReason, 
  formatUnits, 
  parseUnits, 
  applyBps 
} from '../domain.js';
import { contractErrorInfo, decodeHostError } from '../errors.js';

const store = new Store(':memory:');
const chain = new SorobanChain({
  network: 'testnet',
  networkPassphrase: 'Test SDF Network ; September 2015',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  explorerBase: 'https://stellar.expert/explorer/testnet',
  escrowId: '',
  policyId: '',
  signers: {
    buyer: { publicKey: 'test', secret: 'test' },
    seller: { publicKey: 'test', secret: 'test' },
    arbiter: { publicKey: 'test', secret: 'test' },
    owner: { publicKey: 'test', secret: 'test' },
    deployer: { publicKey: 'test', secret: 'test' },
  } as any,
  ephemeralRoles: ['buyer', 'seller', 'arbiter', 'owner', 'deployer'],
  usingCommittedDemoKeys: true,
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

// Get policy for agent
router.get('/policies/:agent', async (req: Request, res: Response) => {
  try {
    const agent = req.params.agent;
    const result = await chain.getPolicy(agent);
    if (!result) {
      return res.status(404).json({ error: 'No policy found for this agent' });
    }
    res.json({ success: true, policy: result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Set policy
router.post('/policies', async (req: Request, res: Response) => {
  try {
    const input = req.body;
    const result = await chain.setPolicy({
      owner: input.owner,
      agent: input.agent,
      token: input.token,
      perTxCap: BigInt(input.perTxCap ?? 0),
      dailyCap: BigInt(input.dailyCap ?? 0),
      allowlistOnly: input.allowlistOnly ?? false,
    });
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Set paused
router.post('/policies/paused', async (req: Request, res: Response) => {
  try {
    const { agent, paused } = req.body;
    const result = await chain.setPaused(agent, paused);
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Set allowed seller
router.post('/policies/allowed', async (req: Request, Res) => {
  try {
    const { agent, seller, allowed } = req.body;
    const result = await chain.setAllowed(agent, seller, allowed);
    res.json({ success: true, txHash: result.hash, ledger: result.ledger });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Simulate spend
router.post('/policies/simulate', async (req: Request, res: Response) => {
  try {
    const { agent, seller, amount } = req.body;
    const result = await chain.checkSpend(agent, seller, BigInt(amount));
    const reason = POLICY_CODES[result.code] || { name: 'Unknown', reason: 'Unknown policy code' };
    res.json({ 
      success: result.code === 0, 
      code: result.code, 
      reason: reason.name, 
      reasonDetail: reason.reason,
      ledger: result.ledger 
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;