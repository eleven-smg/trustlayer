import { describe, it, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { Hono } from 'hono';
import { Keypair } from '@stellar/stellar-sdk';

import { Store } from '../src/db.js';
import { loadConfig, type Config, type SignerRole } from '../src/config.js';
import { AppError } from '../src/errors.js';
import { POLICY_CODES } from '../src/domain.js';
import type { ChainPolicy, CreateJobChainInput, SetPolicyChainInput, TxResult } from '../src/chain.js';
import {
  serializePolicy,
  simulateSpendResult,
  type PoliciesChain,
} from '../src/policy.js';
import { createPoliciesRouter } from '../src/routes/policies.js';
import { createJobsRouter, type JobsChain } from '../src/routes/jobs.js';

const TOKEN = 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC';
/** Valid Ed25519 address distinct from the deployment deployer key, for the policy owner role. */
const OWNER = 'GB4WG6ESPZQF2WOBHQ4QT6UKL4LL4CR4ABMV3XEUAXYHHH2B6B5ZLXUE';

function tx(seq: number, method: string, result: unknown = null): TxResult {
  return { hash: seq.toString(16).padStart(64, '0'), ledger: 1000 + seq, result };
}

interface ChainCalls {
  checkSpend: Array<{ agent: string; seller: string; amount: bigint }>;
  getPolicy: string[];
  isAllowed: Array<{ agent: string; seller: string }>;
  setPolicy: SetPolicyChainInput[];
  setPaused: Array<{ agent: string; paused: boolean }>;
  setAllowed: Array<{ agent: string; seller: string; allowed: boolean }>;
}

class FakePoliciesChain implements PoliciesChain {
  readonly policyId = 'CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5';
  private seq = 0;
  policy: ChainPolicy | null = null;
  allowed = new Map<string, boolean>();
  checkSpendResult: { code: number; ledger: number } = { code: 0, ledger: 123 };
  checkSpendError: unknown = null;
  setPolicyError: unknown = null;
  setPausedError: unknown = null;
  setAllowedError: unknown = null;
  getPolicyError: unknown = null;
  txResult: unknown = null;
  calls: ChainCalls = {
    checkSpend: [],
    getPolicy: [],
    isAllowed: [],
    setPolicy: [],
    setPaused: [],
    setAllowed: [],
  };

  constructor(private readonly config: Config) {}

  publicKey(role: SignerRole): string {
    if (role === 'owner') return OWNER;
    return this.config.signers[role].publicKey();
  }

  async getPolicy(agent: string): Promise<ChainPolicy | null> {
    this.calls.getPolicy.push(agent);
    if (this.getPolicyError) throw this.getPolicyError;
    return this.policy;
  }

  async isAllowed(agent: string, seller: string): Promise<boolean> {
    this.calls.isAllowed.push({ agent, seller });
    return this.allowed.get(`${agent}:${seller}`) ?? false;
  }

  async checkSpend(agent: string, seller: string, amount: bigint): Promise<{ code: number; ledger: number }> {
    this.calls.checkSpend.push({ agent, seller, amount });
    if (this.checkSpendError) throw this.checkSpendError;
    return this.checkSpendResult;
  }

  async setPolicy(input: SetPolicyChainInput): Promise<TxResult> {
    this.calls.setPolicy.push(input);
    if (this.setPolicyError) throw this.setPolicyError;
    this.seq += 1;
    return tx(this.seq, 'setPolicy', this.txResult);
  }

  async setPaused(agent: string, paused: boolean): Promise<TxResult> {
    this.calls.setPaused.push({ agent, paused });
    if (this.setPausedError) throw this.setPausedError;
    this.seq += 1;
    return tx(this.seq, 'setPaused', this.txResult);
  }

  async setAllowed(agent: string, seller: string, allowed: boolean): Promise<TxResult> {
    this.calls.setAllowed.push({ agent, seller, allowed });
    if (this.setAllowedError) throw this.setAllowedError;
    this.seq += 1;
    return tx(this.seq, 'setAllowed', this.txResult);
  }
}

function makePolicy(agent: string, overrides: Partial<ChainPolicy> = {}): ChainPolicy {
  return {
    owner: Keypair.random().publicKey(),
    agent,
    token: TOKEN,
    perTxCap: 1000n,
    dailyCap: 5000n,
    allowlistOnly: false,
    paused: false,
    spentToday: 1200n,
    dayStart: Math.floor(Date.now() / 1000) - 1000,
    totalSpent: 4200n,
    totalTxs: 3,
    updatedAt: 1_700_000_000,
    ...overrides,
  };
}

function setupPolicies() {
  const config = loadConfig();
  const store = new Store(':memory:');
  const chain = new FakePoliciesChain(config);
  const app = new Hono();
  app.route('/api/policies', createPoliciesRouter({ chain, store, config }));
  return { app, chain, store, config };
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

async function sendJson(app: Hono, url: string, method: 'POST' | 'PUT', body: unknown) {
  return app.request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}

describe('Policy simulator (pure)', () => {
  it('projects spend and remaining daily cap without a rollover', () => {
    const agent = Keypair.random().publicKey();
    const now = 1_700_000_000;
    const policy = makePolicy(agent, {
      perTxCap: 1000n,
      dailyCap: 5000n,
      spentToday: 1200n,
      dayStart: now - 1000,
    });
    const out = simulateSpendResult({
      policy,
      allowlisted: true,
      code: 0,
      amount: 800n,
      ledger: 321,
      nowSec: now,
    });
    assert.equal(out.allowed, true);
    assert.equal(out.code, 0);
    assert.equal(out.name, 'OK');
    assert.equal(out.reason, POLICY_CODES[0].reason);
    assert.equal(out.amount, '800');
    assert.equal(out.perTxCap, '1000');
    assert.equal(out.dailyCap, '5000');
    assert.equal(out.spentToday, '1200');
    assert.equal(out.projectedSpentToday, '2000');
    assert.equal(out.remainingDaily, '3800');
    assert.equal(out.projectedRemainingDaily, '3000');
    assert.equal(out.wouldResetDailyWindow, false);
    assert.equal(out.dayStart, now - 1000);
    assert.equal(out.ledger, 321);
    assert.equal(out.evaluatedAt, now);
    assert.equal(out.allowlisted, true);
    assert.equal(out.paused, false);
    assert.deepEqual(out.policy, serializePolicy(policy));
    // JSON-safe: no bigint values anywhere in the payload
    assert.doesNotThrow(() => JSON.stringify(out));
    assert.equal(out.policy?.perTxCap, '1000');
    assert.equal(out.policy?.dailyCap, '5000');
    assert.equal(out.policy?.spentToday, '1200');
    assert.equal(out.policy?.totalSpent, '4200');
  });

  it('resets the rolling daily window after 86400s', () => {
    const agent = Keypair.random().publicKey();
    const now = 1_700_000_000;
    const policy = makePolicy(agent, {
      dailyCap: 5000n,
      spentToday: 4900n,
      dayStart: now - 86_401,
    });
    const out = simulateSpendResult({
      policy,
      allowlisted: false,
      code: 0,
      amount: 800n,
      ledger: 1,
      nowSec: now,
    });
    assert.equal(out.wouldResetDailyWindow, true);
    assert.equal(out.spentToday, '0');
    assert.equal(out.projectedSpentToday, '800');
    assert.equal(out.remainingDaily, '5000');
    assert.equal(out.projectedRemainingDaily, '4200');
  });

  it('treats dailyCap 0 as unlimited (null remaining) and does not project rejected spends', () => {
    const agent = Keypair.random().publicKey();
    const now = 1_700_000_000;
    const policy = makePolicy(agent, {
      dailyCap: 0n,
      spentToday: 250n,
      dayStart: now - 10,
      paused: true,
    });
    const out = simulateSpendResult({
      policy,
      allowlisted: false,
      code: 2,
      amount: 500n,
      ledger: 2,
      nowSec: now,
    });
    assert.equal(out.allowed, false);
    assert.equal(out.remainingDaily, null);
    assert.equal(out.projectedRemainingDaily, null);
    assert.equal(out.spentToday, '250');
    assert.equal(out.projectedSpentToday, '250');
    assert.equal(out.paused, true);
  });

  it('maps every failure code with name and reason', () => {
    const agent = Keypair.random().publicKey();
    const now = 1_700_000_000;
    for (const code of [1, 2, 3, 4, 5, 6]) {
      const out = simulateSpendResult({
        policy: code === 1 ? null : makePolicy(agent),
        allowlisted: false,
        code,
        amount: 100n,
        ledger: 9,
        nowSec: now,
      });
      assert.equal(out.allowed, false);
      assert.equal(out.code, code);
      assert.equal(out.name, POLICY_CODES[code].name);
      assert.equal(out.reason, POLICY_CODES[code].reason);
    }
  });

  it('resets exactly at the 86400s rollover boundary', () => {
    const agent = Keypair.random().publicKey();
    const now = 1_700_000_000;
    const policy = makePolicy(agent, {
      dailyCap: 5000n,
      spentToday: 4900n,
      dayStart: now - 86_400,
    });
    const out = simulateSpendResult({
      policy,
      allowlisted: true,
      code: 0,
      amount: 100n,
      ledger: 1,
      nowSec: now,
    });
    assert.equal(out.wouldResetDailyWindow, true);
    assert.equal(out.spentToday, '0');
    assert.equal(out.projectedSpentToday, '100');
    assert.equal(out.remainingDaily, '5000');
    assert.equal(out.projectedRemainingDaily, '4900');
  });
});

describe('Policies API routes (fake chain, in-memory store)', () => {
  const stores: Store[] = [];
  afterEach(() => {
    while (stores.length > 0) {
      try {
        stores.pop()?.close();
      } catch {
        // already closed
      }
    }
  });

  function setup() {
    const ctx = setupPolicies();
    stores.push(ctx.store);
    return ctx;
  }

  it('route ordering: POST /api/policies/simulate is handled as simulate, not :agent', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    const seller = config.signers.seller.publicKey();
    chain.policy = makePolicy(agent);
    chain.allowed.set(`${agent}:${seller}`, true);
    chain.checkSpendResult = { code: 0, ledger: 777 };

    const res = await sendJson(app, '/api/policies/simulate', 'POST', { agent, seller, amount: '500' });
    assert.equal(res.status, 200);
    const body = await readJson(res);
    assert.equal(body.success, true);
    assert.equal(body.allowed, true);
    assert.equal(body.ledger, 777);
    assert.equal(chain.calls.checkSpend.length, 1);
    assert.equal(chain.calls.checkSpend[0].amount, 500n);
  });

  it('simulate returns code 0 allowed projection', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    const seller = config.signers.seller.publicKey();
    const now = Math.floor(Date.now() / 1000);
    chain.policy = makePolicy(agent, {
      perTxCap: 1000n,
      dailyCap: 5000n,
      spentToday: 1200n,
      dayStart: now - 500,
      allowlistOnly: true,
      paused: false,
    });
    chain.allowed.set(`${agent}:${seller}`, true);
    chain.checkSpendResult = { code: 0, ledger: 555 };

    const res = await sendJson(app, '/api/policies/simulate', 'POST', { agent, seller, amount: '800' });
    assert.equal(res.status, 200);
    const body = await readJson(res);
    assert.equal(body.success, true);
    assert.equal(body.allowed, true);
    assert.equal(body.code, 0);
    assert.equal(body.name, 'OK');
    assert.equal(body.reason, POLICY_CODES[0].reason);
    assert.equal(body.perTxCap, '1000');
    assert.equal(body.dailyCap, '5000');
    assert.equal(body.spentToday, '1200');
    assert.equal(body.projectedSpentToday, '2000');
    assert.equal(body.remainingDaily, '3800');
    assert.equal(body.projectedRemainingDaily, '3000');
    assert.equal(body.wouldResetDailyWindow, false);
    assert.equal(body.allowlisted, true);
    assert.equal(body.paused, false);
    assert.equal(body.ledger, 555);
    assert.equal(body.amount, '800');
    assert.equal(typeof body.evaluatedAt, 'number');
    assert.equal((body.policy as Record<string, unknown>).perTxCap, '1000');
  });

  it('simulate surfaces each contract failure code with decoded name and reason', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    const seller = config.signers.seller.publicKey();

    const cases: Array<{ code: number; policy: ChainPolicy | null; amount: string; allowed: boolean }> = [
      { code: 1, policy: null, amount: '100', allowed: false },
      { code: 2, policy: makePolicy(agent, { paused: true }), amount: '100', allowed: false },
      { code: 3, policy: makePolicy(agent), amount: '0', allowed: false },
      { code: 4, policy: makePolicy(agent, { perTxCap: 100n }), amount: '200', allowed: false },
      {
        code: 5,
        policy: makePolicy(agent, { allowlistOnly: true }),
        amount: '100',
        allowed: false,
      },
      { code: 6, policy: makePolicy(agent, { dailyCap: 1500n, spentToday: 1200n }), amount: '500', allowed: false },
    ];

    for (const tc of cases) {
      chain.policy = tc.policy;
      chain.allowed.clear();
      chain.checkSpendResult = { code: tc.code, ledger: 42 };
      const res = await sendJson(app, '/api/policies/simulate', 'POST', {
        agent,
        seller,
        amount: tc.amount,
      });
      assert.equal(res.status, 200, `code ${tc.code}`);
      const body = await readJson(res);
      assert.equal(body.success, true);
      assert.equal(body.allowed, tc.allowed);
      assert.equal(body.code, tc.code);
      assert.equal(body.name, POLICY_CODES[tc.code].name);
      assert.equal(body.reason, POLICY_CODES[tc.code].reason);
      if (tc.code === 1) {
        assert.equal(body.policy, null);
      }
      if (tc.code === 2) {
        assert.equal(body.paused, true);
      }
      if (tc.code === 5) {
        assert.equal(body.allowlisted, false);
      }
    }
  });

  it('simulate best-effort policy/allowlist reads do not fail the dry-run', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    const seller = config.signers.seller.publicKey();
    chain.policy = null;
    chain.checkSpendResult = { code: 0, ledger: 10 };
    chain.getPolicyError = new Error('rpc timeout');

    const res = await sendJson(app, '/api/policies/simulate', 'POST', { agent, seller, amount: '10' });
    assert.equal(res.status, 200);
    const body = await readJson(res);
    assert.equal(body.allowed, true);
    assert.equal(body.policy, null);
    assert.equal(body.allowlisted, false);
  });

  it('simulate validates addresses and integer amounts with 400 (no chain call)', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    const seller = config.signers.seller.publicKey();
    const badBodies: unknown[] = [
      { agent: 'not-an-address', seller, amount: '100' },
      { agent, seller: 'bad', amount: '100' },
      { agent, seller, amount: '1.5' },
      { agent, seller, amount: 'abc' },
      { agent, seller, amount: '' },
      { agent, seller },
      { agent: 123, seller, amount: '100' },
    ];
    for (const body of badBodies) {
      const res = await sendJson(app, '/api/policies/simulate', 'POST', body as Record<string, unknown>);
      assert.equal(res.status, 400, JSON.stringify(body));
      const parsed = await readJson(res);
      assert.equal(parsed.success, false);
      assert.equal(typeof parsed.code, 'string');
      assert.equal(typeof parsed.error, 'string');
    }
    assert.equal(chain.calls.checkSpend.length, 0);
    // Negative integers are passed through so the contract returns InvalidAmount
    chain.checkSpendResult = { code: 3, ledger: 1 };
    const neg = await sendJson(app, '/api/policies/simulate', 'POST', { agent, seller, amount: '-5' });
    assert.equal(neg.status, 200);
    assert.equal((await readJson(neg)).code, 3);
    assert.equal(chain.calls.checkSpend[0].amount, -5n);
  });

  it('GET /:agent returns 200 with stringified bigints, 404 NO_POLICY, and 400 for invalid address', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    const policy = makePolicy(agent);
    chain.policy = policy;

    const res = await app.request(`/api/policies/${agent}`);
    assert.equal(res.status, 200);
    const body = await readJson(res);
    assert.equal(body.success, true);
    const serialized = body.policy as Record<string, unknown>;
    assert.equal(serialized.agent, agent);
    assert.equal(serialized.perTxCap, '1000');
    assert.equal(serialized.dailyCap, '5000');
    assert.equal(serialized.spentToday, '1200');
    assert.equal(serialized.totalSpent, '4200');
    assert.equal(serialized.allowlistOnly, false);
    assert.equal(serialized.paused, false);

    chain.policy = null;
    const missing = await app.request(`/api/policies/${agent}`);
    assert.equal(missing.status, 404);
    const missingBody = await readJson(missing);
    assert.equal(missingBody.success, false);
    assert.equal(missingBody.code, 'NO_POLICY');
    assert.equal(missingBody.error, 'No policy found for this agent');

    const invalid = await app.request('/api/policies/not-an-address');
    assert.equal(invalid.status, 400);
    const invalidBody = await readJson(invalid);
    assert.equal(invalidBody.success, false);
    assert.equal(invalidBody.code, 'INVALID_ADDRESS');
  });

  it('PUT /:agent validates caps before calling the chain', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    const badBodies: unknown[] = [
      { perTxCap: '-1', dailyCap: '100' },
      { perTxCap: '100', dailyCap: '-5' },
      { perTxCap: '1.5', dailyCap: '100' },
      { perTxCap: 'abc', dailyCap: '100' },
      { perTxCap: '100' },
      { dailyCap: '100' },
      { perTxCap: '100', dailyCap: '100', allowlistOnly: 'yes' },
      { perTxCap: '100', dailyCap: '100', token: 'not-a-contract' },
    ];
    for (const body of badBodies) {
      const res = await sendJson(app, `/api/policies/${agent}`, 'PUT', body as Record<string, unknown>);
      assert.equal(res.status, 400, JSON.stringify(body));
      const parsed = await readJson(res);
      assert.equal(parsed.success, false);
      assert.equal(typeof parsed.code, 'string');
    }
    const badAgent = await sendJson(app, '/api/policies/nope', 'PUT', {
      perTxCap: '100',
      dailyCap: '100',
    });
    assert.equal(badAgent.status, 400);
    assert.equal(chain.calls.setPolicy.length, 0);
  });

  it('PUT /:agent uses chain owner + default token and returns top-level hash/ledger/result', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    chain.txResult = 7n;

    const res = await sendJson(app, `/api/policies/${agent}`, 'PUT', {
      perTxCap: '1000',
      dailyCap: '5000',
    });
    assert.equal(res.status, 200);
    const body = await readJson(res);
    assert.equal(body.success, true);
    assert.match(String(body.hash), /^[0-9a-f]{64}$/);
    assert.equal(typeof body.ledger, 'number');
    assert.equal(body.result, '7');
    assert.equal(chain.calls.setPolicy.length, 1);
    const input = chain.calls.setPolicy[0];
    assert.equal(input.owner, chain.publicKey('owner'));
    assert.notEqual(input.owner, config.deployment.deployer ?? '');
    assert.equal(input.agent, agent);
    assert.equal(input.token, config.token.contractId);
    assert.equal(input.perTxCap, 1000n);
    assert.equal(input.dailyCap, 5000n);
    assert.equal(input.allowlistOnly, false);
  });

  it('PUT /:agent honors explicit token and allowlistOnly, and trims addresses', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    const res = await sendJson(app, `/api/policies/%20${agent}%20`, 'PUT', {
      token: ` ${TOKEN} `,
      perTxCap: '0',
      dailyCap: '0',
      allowlistOnly: true,
    });
    assert.equal(res.status, 200);
    const input = chain.calls.setPolicy[0];
    assert.equal(input.agent, agent);
    assert.equal(input.token, TOKEN);
    assert.equal(input.perTxCap, 0n);
    assert.equal(input.dailyCap, 0n);
    assert.equal(input.allowlistOnly, true);
  });

  it('PUT /:agent preserves AppError 422 CONTRACT_REJECTED with contract details', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    chain.setPolicyError = new AppError(422, 'CONTRACT_REJECTED', 'Caps cannot be negative.', {
      contract: 'policy',
      contractCode: 8,
      contractError: 'InvalidCaps',
    });
    const res = await sendJson(app, `/api/policies/${agent}`, 'PUT', {
      perTxCap: '100',
      dailyCap: '200',
    });
    assert.equal(res.status, 422);
    const body = await readJson(res);
    assert.equal(body.success, false);
    assert.equal(body.code, 'CONTRACT_REJECTED');
    assert.equal(body.error, 'Caps cannot be negative.');
    const details = body.details as Record<string, unknown>;
    assert.equal(details.contract, 'policy');
    assert.equal(details.contractCode, 8);
    assert.equal(details.contractError, 'InvalidCaps');
  });

  it('POST /:agent/pause validates boolean, defaults to paused=true, supports unpause, returns tx hash', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();

    const paused = await sendJson(app, `/api/policies/${agent}/pause`, 'POST', {});
    assert.equal(paused.status, 200);
    const pausedBody = await readJson(paused);
    assert.equal(pausedBody.success, true);
    assert.match(String(pausedBody.hash), /^[0-9a-f]{64}$/);
    assert.equal(typeof pausedBody.ledger, 'number');
    assert.deepEqual(chain.calls.setPaused[0], { agent, paused: true });

    const unpaused = await sendJson(app, `/api/policies/${agent}/pause`, 'POST', { paused: false });
    assert.equal(unpaused.status, 200);
    assert.deepEqual(chain.calls.setPaused[1], { agent, paused: false });

    const bad = await sendJson(app, `/api/policies/${agent}/pause`, 'POST', { paused: 'yes' });
    assert.equal(bad.status, 400);
    const badBody = await readJson(bad);
    assert.equal(badBody.success, false);
    assert.equal(badBody.code, 'INVALID_BOOLEAN');
    assert.equal(chain.calls.setPaused.length, 2);
  });

  it('POST /:agent/allowlist adds/revokes seller and validates inputs', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    const seller = config.signers.seller.publicKey();

    const added = await sendJson(app, `/api/policies/${agent}/allowlist`, 'POST', { seller });
    assert.equal(added.status, 200);
    const addedBody = await readJson(added);
    assert.equal(addedBody.success, true);
    assert.match(String(addedBody.hash), /^[0-9a-f]{64}$/);
    assert.deepEqual(chain.calls.setAllowed[0], { agent, seller, allowed: true });

    const revoked = await sendJson(app, `/api/policies/${agent}/allowlist`, 'POST', {
      seller,
      allowed: false,
    });
    assert.equal(revoked.status, 200);
    assert.deepEqual(chain.calls.setAllowed[1], { agent, seller, allowed: false });

    const badSeller = await sendJson(app, `/api/policies/${agent}/allowlist`, 'POST', {
      seller: 'not-an-address',
    });
    assert.equal(badSeller.status, 400);
    const badAllowed = await sendJson(app, `/api/policies/${agent}/allowlist`, 'POST', {
      seller,
      allowed: 'yes',
    });
    assert.equal(badAllowed.status, 400);
    assert.equal(chain.calls.setAllowed.length, 2);
  });

  it('maps unexpected chain errors to 500 with response shape', async () => {
    const { app, chain, config } = setup();
    const agent = config.signers.buyer.publicKey();
    chain.setPausedError = new Error('boom');
    const res = await sendJson(app, `/api/policies/${agent}/pause`, 'POST', { paused: true });
    assert.equal(res.status, 500);
    const body = await readJson(res);
    assert.equal(body.success, false);
    assert.equal(body.code, 'INTERNAL_ERROR');
    assert.equal(body.error, 'boom');
  });
});

class FakeJobsChain implements JobsChain {
  readonly network = 'testnet';
  readonly escrowId = 'CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML';
  readonly policyId = 'CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5';
  private seq = 0;
  private jobCounter = 0;
  fundCalls = 0;
  checkSpendCalls: Array<{ agent: string; seller: string; amount: bigint }> = [];
  checkSpendResult: { code: number; ledger: number } = { code: 0, ledger: 100 };
  checkSpendError: unknown = null;

  constructor(private readonly config: Config) {}

  publicKey(role: SignerRole): string {
    return this.config.signers[role].publicKey();
  }

  private tx(method: string, result: unknown = null): TxResult {
    this.seq += 1;
    return { hash: `${method}:${this.seq}`.padEnd(64, '0').slice(0, 64), ledger: 100 + this.seq, result };
  }

  async checkSpend(agent: string, seller: string, amount: bigint): Promise<{ code: number; ledger: number }> {
    this.checkSpendCalls.push({ agent, seller, amount });
    if (this.checkSpendError) throw this.checkSpendError;
    return this.checkSpendResult;
  }

  async getJobCount(): Promise<number> {
    return this.jobCounter;
  }

  async createJob(_input: CreateJobChainInput): Promise<TxResult> {
    this.jobCounter += 1;
    return this.tx('create', BigInt(this.jobCounter));
  }

  async fund(_jobId: number): Promise<TxResult> {
    this.fundCalls += 1;
    return this.tx('fund');
  }

  async deliver(_jobId: number, _deliveryHash: Uint8Array, _receiptHash: Uint8Array): Promise<TxResult> {
    return this.tx('deliver');
  }

  async approve(_jobId: number): Promise<TxResult> {
    return this.tx('approve');
  }

  async autoRelease(_jobId: number): Promise<TxResult> {
    return this.tx('autoRelease');
  }

  async dispute(_jobId: number, _reasonHash: Uint8Array): Promise<TxResult> {
    return this.tx('dispute');
  }

  async resolve(_jobId: number, _buyerRefundBps: number): Promise<TxResult> {
    return this.tx('resolve');
  }

  async cancel(_jobId: number): Promise<TxResult> {
    return this.tx('cancel');
  }

  async expire(_jobId: number): Promise<TxResult> {
    return this.tx('expire');
  }
}

describe('Jobs fund policy preflight (fake chain with checkSpend)', () => {
  const stores: Store[] = [];
  afterEach(() => {
    while (stores.length > 0) {
      try {
        stores.pop()?.close();
      } catch {
        // already closed
      }
    }
  });

  async function setupJob() {
    const config = loadConfig();
    const store = new Store(':memory:');
    stores.push(store);
    const chain = new FakeJobsChain(config);
    const app = new Hono();
    app.route('/api', createJobsRouter({ chain, store, config }));
    const created = await sendJson(app, '/api/jobs', 'POST', { amount: '10000', spec: 'preflight test' });
    assert.equal(created.status, 200);
    const createdBody = await readJson(created);
    return { app, chain, store, config, jobId: createdBody.jobId as number };
  }

  it('rejects a paused policy (code 2) with 422 POLICY_REJECTED and does not call fund', async () => {
    const { app, chain, store, jobId } = await setupJob();
    chain.checkSpendResult = { code: 2, ledger: 200 };

    const res = await sendJson(app, `/api/jobs/${jobId}/fund`, 'POST', {});
    assert.equal(res.status, 422);
    const body = await readJson(res);
    assert.equal(body.success, false);
    assert.equal(body.code, 'POLICY_REJECTED');
    assert.equal(body.error, POLICY_CODES[2].reason);
    const details = body.details as Record<string, unknown>;
    assert.equal(details.contract, 'policy');
    assert.equal(details.policyCode, 2);
    assert.equal(details.policyError, 'Paused');
    assert.equal(details.reason, POLICY_CODES[2].reason);
    assert.equal(details.amount, '10000');
    assert.equal(typeof details.agent, 'string');
    assert.equal(typeof details.seller, 'string');
    assert.equal(chain.checkSpendCalls.length, 1);
    assert.equal(chain.checkSpendCalls[0].amount, 10000n);
    assert.equal(chain.fundCalls, 0);
    assert.equal(store.getJob(jobId)?.state, 'Created');
  });

  it('rejects other policy failures (e.g. DailyCapExceeded code 6) without funding', async () => {
    const { app, chain, jobId } = await setupJob();
    chain.checkSpendResult = { code: 6, ledger: 201 };
    const res = await sendJson(app, `/api/jobs/${jobId}/fund`, 'POST', {});
    assert.equal(res.status, 422);
    const body = await readJson(res);
    assert.equal(body.code, 'POLICY_REJECTED');
    assert.equal(body.error, POLICY_CODES[6].reason);
    assert.equal((body.details as Record<string, unknown>).policyError, 'DailyCapExceeded');
    assert.equal(chain.fundCalls, 0);
  });

  it('funds when the policy allows the spend (code 0)', async () => {
    const { app, chain, store, jobId } = await setupJob();
    chain.checkSpendResult = { code: 0, ledger: 202 };
    const res = await sendJson(app, `/api/jobs/${jobId}/fund`, 'POST', {});
    assert.equal(res.status, 200);
    const body = await readJson(res);
    assert.equal(body.success, true);
    assert.equal(body.state, 'Funded');
    assert.equal(chain.fundCalls, 1);
    assert.equal(store.getJob(jobId)?.state, 'Funded');
  });

  it('preserves legacy behaviour for NoPolicy (code 1) and funds', async () => {
    const { app, chain, jobId } = await setupJob();
    chain.checkSpendResult = { code: 1, ledger: 203 };
    const res = await sendJson(app, `/api/jobs/${jobId}/fund`, 'POST', {});
    assert.equal(res.status, 200);
    assert.equal((await readJson(res)).state, 'Funded');
    assert.equal(chain.fundCalls, 1);
  });

  it('maps checkSpend AppError/errors and never calls fund', async () => {
    const { app, chain, jobId } = await setupJob();
    chain.checkSpendError = new AppError(503, 'NOT_DEPLOYED', 'Contracts are not deployed yet.', {
      policyId: '',
    });
    const res = await sendJson(app, `/api/jobs/${jobId}/fund`, 'POST', {});
    assert.equal(res.status, 503);
    const body = await readJson(res);
    assert.equal(body.success, false);
    assert.equal(body.code, 'NOT_DEPLOYED');
    assert.equal(body.error, 'Contracts are not deployed yet.');
    assert.equal(chain.fundCalls, 0);

    chain.checkSpendError = new Error('rpc down');
    const res2 = await sendJson(app, `/api/jobs/${jobId}/fund`, 'POST', {});
    assert.equal(res2.status, 500);
    const body2 = await readJson(res2);
    assert.equal(body2.success, false);
    assert.equal(body2.error, 'rpc down');
    assert.equal(chain.fundCalls, 0);
  });

  it('returns INVALID_STATE before policy preflight when the job is already funded', async () => {
    const { app, chain, jobId } = await setupJob();
    chain.checkSpendResult = { code: 0, ledger: 204 };
    const first = await sendJson(app, `/api/jobs/${jobId}/fund`, 'POST', {});
    assert.equal(first.status, 200);
    assert.equal(chain.fundCalls, 1);
    assert.equal(chain.checkSpendCalls.length, 1);

    const callsBefore = chain.checkSpendCalls.length;
    chain.checkSpendResult = { code: 2, ledger: 205 };
    const second = await sendJson(app, `/api/jobs/${jobId}/fund`, 'POST', {});
    assert.equal(second.status, 409);
    const body = await readJson(second);
    assert.equal(body.code, 'INVALID_STATE');
    assert.equal(chain.checkSpendCalls.length, callsBefore);
    assert.equal(chain.fundCalls, 1);
  });

  it('returns DEADLINE_PASSED before policy preflight when the deadline has elapsed', async () => {
    const { app, chain, store, jobId } = await setupJob();
    const job = store.getJob(jobId);
    assert.ok(job);
    job.deadline = Math.floor(Date.now() / 1000) - 10;
    store.upsertJob(job);
    chain.checkSpendResult = { code: 2, ledger: 206 };

    const res = await sendJson(app, `/api/jobs/${jobId}/fund`, 'POST', {});
    assert.equal(res.status, 422);
    const body = await readJson(res);
    assert.equal(body.code, 'DEADLINE_PASSED');
    assert.equal(chain.checkSpendCalls.length, 0);
    assert.equal(chain.fundCalls, 0);
  });

  it('rejects caps or amounts outside the i128 range with 400 before calling the chain', async () => {
    const config = loadConfig();
    const store = new Store(':memory:');
    try {
      const chain = new FakePoliciesChain(config);
      const app = new Hono();
      app.route('/api/policies', createPoliciesRouter({ chain, store, config }));
      const huge = (2n ** 127n).toString();
      const agent = chain.publicKey('buyer');

      const put = await sendJson(app, `/api/policies/${agent}`, 'PUT', {
        perTxCap: huge,
        dailyCap: '1000',
      });
      assert.equal(put.status, 400);
      assert.equal((await readJson(put)).code, 'INVALID_CAP');
      assert.equal(chain.calls.setPolicy.length, 0);

      const sim = await sendJson(app, '/api/policies/simulate', 'POST', {
        agent,
        seller: chain.publicKey('seller'),
        amount: huge,
      });
      assert.equal(sim.status, 400);
      assert.equal((await readJson(sim)).code, 'INVALID_AMOUNT');
      assert.equal(chain.calls.checkSpend.length, 0);
    } finally {
      store.close();
    }
  });
});
