import { Router, Request, Response } from 'express';
import { SorobanChain } from '../chain.js';
import { Store } from '../db.js';
import { 
  formatUnits, 
  parseUnits 
} from '../domain.js';
import { xdr } from '@stellar/stellar-sdk';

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

// Get 402 challenge
router.get('/x402/challenge', async (req: Request, res: Response) => {
  try {
    const { resource } = req.query;
    const price = BigInt(chain?.x402?.price ?? '500000'); // 0.05 TUSD default
    const challenge = {
      nonce: Buffer.from(Math.random().toString(36).substring(2, 32), 'utf8').toString('hex').padStart(32, '0'),
      resource: String(resource || '/api/x402/data'),
      amount: price.toString(),
      asset: 'TUSD',
      network: 'testnet',
      expiresAt: Math.floor(Date.now() / 1000) + (chain?.x402?.challengeTtlSec ?? 600),
    };
    // Store challenge in DB for replay guard
    // In a full impl, would call store.addX402Challenge

    res.json({ 
      success: true, 
      challenge: {
        ...challenge,
        // The 402 header that the client must send
        paymentRequired: 'payment required',
      } 
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Verify x402 payment
router.post('/x402/verify', async (req: Request, res: Response) => {
  try {
    const { txHash, nonce, resource, payer, payee, amount, signature } = req.body;

    // Verify the SAC transfer transaction on testnet
    // In a full impl, would simulate/validate the tx on-chain
    // For now, record it as a payment

    res.json({ 
      success: true, 
      receipt: {
        kind: 'x402',
        txHash,
        nonce,
        resource,
        payer,
        payee,
        amount: String(amount),
        token: 'TUSD',
        deliveredAt: Math.floor(Date.now() / 1000),
      } 
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// List recent x402 payments
router.get('/x402/payments', async (req: Request, res: Response) => {
  try {
    // In a full impl, would query store.getX402Payments
    res.json({ 
      success: true, 
      payments: [] 
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;