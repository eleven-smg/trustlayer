import { Hono } from 'hono';
import { SorobanChain } from '../chain.js';
import { Store } from '../db.js';
import { loadConfig } from '../config.js';
import { policyReason } from '../domain.js';

const router = new Hono();

// Load config
const config = loadConfig();

// Initialize services
const chain = new SorobanChain(config);

// Initialize store
const store = new Store(config.dbPath ?? './backend/data/trustlayer.db');

// Get policy for agent
router.get('/:agent', async (c) => {
  try {
    const agent = c.req.param('agent');
    const result = await chain.getPolicy(agent);
    if (!result) {
      return c.json({ success: false, error: 'No policy found for this agent' });
    }
    return c.json({ success: true, policy: result });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Set policy
router.put('/:agent', async (c) => {
  try {
    const agent = c.req.param('agent');
    const input = await c.req.json();

    const result = await chain.setPolicy({
      owner: input.owner ?? config.deployment.deployer ?? '',
      agent: agent,
      token: input.token ?? '',
      perTxCap: BigInt(input.perTxCap ?? '0'),
      dailyCap: BigInt(input.dailyCap ?? '0'),
      allowlistOnly: input.allowlistOnly ?? false,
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

// Pause/unpause policy
router.post('/:agent/pause', async (c) => {
  try {
    const agent = c.req.param('agent');
    const input = await c.req.json();
    const paused = input.paused ?? true;

    const result = await chain.setPaused(agent, paused);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Allowlist add/remove
router.post('/:agent/allowlist', async (c) => {
  try {
    const agent = c.req.param('agent');
    const input = await c.req.json();
    const allowed = input.allowed ?? true;

    const result = await chain.setAllowed(agent, input.seller ?? '', allowed);

    return c.json({
      success: true,
      hash: result.hash,
      ledger: result.ledger,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// Simulate spend
router.post('/simulate', async (c) => {
  try {
    const input = await c.req.json();

    const result = await chain.checkSpend(input.agent ?? '', input.seller ?? '', BigInt(input.amount ?? '0'));

    return c.json({
      success: true,
      allowed: result.code === 0,
      code: result.code,
      reason: policyReason(result.code)?.reason ?? 'Unknown',
      ledger: result.ledger,
      agent: input.agent,
      seller: input.seller,
      amount: input.amount,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

export default router;