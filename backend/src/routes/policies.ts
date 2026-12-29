import { Hono } from 'hono';
import type { Context } from 'hono';
import { toJsonSafe } from '../chain.js';
import type { Store } from '../db.js';
import type { Config } from '../config.js';
import { nowSec, policyReason } from '../domain.js';
import { AppError } from '../errors.js';
import {
  parseAddress,
  parseAmount,
  parseCap,
  parseContractAddress,
  parseOptionalBoolean,
  policyPreflight,
  serializePolicy,
  simulateSpendResult,
  type PoliciesChain,
} from '../policy.js';

export interface PoliciesRouterDeps {
  chain: PoliciesChain;
  store: Store;
  config: Config;
}

function errorResponse(c: Context, err: unknown) {
  const isApp = err instanceof AppError;
  const status = isApp ? err.status : 500;
  const payload = {
    success: false as const,
    code: isApp ? err.code : 'INTERNAL_ERROR',
    error: err instanceof Error ? err.message : String(err),
    details: isApp ? err.details : {},
  };
  if (status === 400) return c.json(payload, 400);
  if (status === 404) return c.json(payload, 404);
  if (status === 409) return c.json(payload, 409);
  if (status === 422) return c.json(payload, 422);
  if (status === 502) return c.json(payload, 502);
  if (status === 503) return c.json(payload, 503);
  if (status === 504) return c.json(payload, 504);
  return c.json(payload, 500);
}

async function readJson(c: Context): Promise<Record<string, unknown>> {
  const raw = await c.req.json().catch(() => ({}));
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

export function createPoliciesRouter({ chain, store, config }: PoliciesRouterDeps): Hono {
  const router = new Hono();

  /** Refresh the SQLite projection from the on-chain policy so list/allowlist views stay current. */
  async function syncPolicy(agent: string): Promise<void> {
    const policy = await chain.getPolicy(agent).catch(() => null);
    if (policy) store.upsertPolicy(serializePolicy(policy));
  }

  // Simulate a spend against the on-chain policy (registered before /:agent).
  router.post('/simulate', async (c) => {
    try {
      const body = await readJson(c);
      const agent = parseAddress(body.agent, 'agent');
      const seller = parseAddress(body.seller, 'seller');
      const amount = parseAmount(body.amount, 'amount');

      const preflight = await policyPreflight(chain, agent, seller, amount);
      const [policy, allowlisted] = await Promise.all([
        chain.getPolicy(agent).catch(() => null),
        chain.isAllowed(agent, seller).catch(() => false),
      ]);

      const simulated = simulateSpendResult({
        policy,
        allowlisted: Boolean(allowlisted),
        code: preflight.code,
        amount,
        ledger: preflight.ledger,
        nowSec: nowSec(),
      });
      return c.json({ success: true as const, ...simulated });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Get policy for agent
  router.get('/:agent', async (c) => {
    try {
      const agent = parseAddress(c.req.param('agent'), 'agent');
      const policy = await chain.getPolicy(agent);
      if (!policy) {
        return c.json(
          { success: false, code: 'NO_POLICY', error: 'No policy found for this agent' },
          404,
        );
      }
      return c.json({ success: true, policy: serializePolicy(policy) });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Create/update policy
  router.put('/:agent', async (c) => {
    try {
      const agent = parseAddress(c.req.param('agent'), 'agent');
      const body = await readJson(c);
      const token =
        body.token === undefined || body.token === null || body.token === ''
          ? config.token.contractId
          : parseContractAddress(body.token, 'token');
      const perTxCap = parseCap(body.perTxCap, 'perTxCap');
      const dailyCap = parseCap(body.dailyCap, 'dailyCap');
      const allowlistOnly = parseOptionalBoolean(body.allowlistOnly, 'allowlistOnly', false);
      const owner = chain.publicKey('owner');

      const result = await chain.setPolicy({
        owner,
        agent,
        token,
        perTxCap,
        dailyCap,
        allowlistOnly,
      });
      await syncPolicy(agent);

      return c.json({
        success: true,
        hash: result.hash,
        ledger: result.ledger,
        result: toJsonSafe(result.result ?? null),
      });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Pause/unpause policy
  router.post('/:agent/pause', async (c) => {
    try {
      const agent = parseAddress(c.req.param('agent'), 'agent');
      const body = await readJson(c);
      const paused = parseOptionalBoolean(body.paused, 'paused', true);
      const result = await chain.setPaused(agent, paused);
      await syncPolicy(agent);
      return c.json({
        success: true,
        hash: result.hash,
        ledger: result.ledger,
        result: toJsonSafe(result.result ?? null),
      });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // List recorded allowlist entries for an agent (local projection of allowlist txs)
  router.get('/:agent/allowlist', async (c) => {
    try {
      const agent = parseAddress(c.req.param('agent'), 'agent');
      return c.json({ success: true as const, agent, sellers: store.listPolicySellers(agent) });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  // Allowlist add/remove
  router.post('/:agent/allowlist', async (c) => {
    try {
      const agent = parseAddress(c.req.param('agent'), 'agent');
      const body = await readJson(c);
      const seller = parseAddress(body.seller, 'seller');
      const allowed = parseOptionalBoolean(body.allowed, 'allowed', true);
      const result = await chain.setAllowed(agent, seller, allowed);
      const actual = await chain.isAllowed(agent, seller).catch(() => allowed);
      store.setPolicySeller(agent, seller, actual, nowSec());
      await syncPolicy(agent);
      return c.json({
        success: true,
        hash: result.hash,
        ledger: result.ledger,
        result: toJsonSafe(result.result ?? null),
      });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  return router;
}

export { policyPreflight, policyReason, simulateSpendResult };
export type { PoliciesChain };
export default createPoliciesRouter;
