/**
 * TrustLayer P3-T7 — E2E smoke test for the seeded demo story.
 *
 * Verifies, from API projection AND independently from on-chain Soroban state:
 *   - GET /api/health is ok with hasLiveDeployment=true
 *   - [seed:good] marker job exists exactly once, API + chain state === Released
 *   - [seed:bad]  marker job exists exactly once, API + chain state === Refunded
 *   - key tx hashes are present on both jobs (create/fund/deliver/autoRelease,
 *     create/fund/deliver/dispute/resolve)
 *   - receipts and timeline API return records for the marker jobs
 *   - buyer policy exists and the seller is allowlisted
 *
 * Prints PASS/FAIL per assertion and a JSON summary. Exits 1 on any failure.
 *
 * Run:  API_BASE=http://127.0.0.1:8795 npx tsx scripts/smoke-e2e.ts
 */

import { loadConfig } from '../backend/src/config.js';
import { SorobanChain } from '../backend/src/chain.js';

// ------------------------------------------------------------------ config

const API_BASE = (process.env.API_BASE ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
const GOOD_MARKER = '[seed:good]';
const BAD_MARKER = '[seed:bad]';
const HEX64 = /^[0-9a-fA-F]{64}$/;

// ------------------------------------------------------------------ types

interface ApiJobTx {
  create?: string;
  fund?: string;
  deliver?: string;
  approve?: string;
  autoRelease?: string;
  dispute?: string;
  resolve?: string;
  cancel?: string;
  expire?: string;
}

interface ApiJob {
  id: number;
  buyer: string;
  seller: string;
  token: string;
  amount: string;
  deadline: number;
  challengeWindow: number;
  arbiter: string;
  specHash: string;
  spec: string | null;
  state: string;
  createdAt: number;
  fundedAt: number;
  deliveredAt: number;
  resolvedAt: number;
  deliveryHash: string | null;
  receiptHash: string | null;
  disputeReasonHash: string | null;
  disputeReason: string | null;
  buyerRefundBps: number;
  buyerRefund: string | null;
  sellerPayout: string | null;
  tx: ApiJobTx;
  label: string | null;
  seeded: boolean;
  updatedAt: number;
}

interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

// ------------------------------------------------------------------ state

const checks: Check[] = [];

function check(name: string, pass: boolean, detail?: string): boolean {
  checks.push({ name, pass, ...(detail !== undefined ? { detail } : {}) });
  const symbol = pass ? 'PASS' : 'FAIL';
  console.log(`${symbol}: ${name}${detail !== undefined ? ` — ${detail}` : ''}`);
  return pass;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function getJson(path: string): Promise<{ status: number; ok: boolean; body: Record<string, unknown> }> {
  const res = await fetch(API_BASE + path, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = { raw: text };
  }
  return { status: res.status, ok: res.ok, body };
}

function hasTxHash(tx: ApiJobTx | undefined, key: keyof ApiJobTx): boolean {
  const value = tx?.[key];
  return typeof value === 'string' && HEX64.test(value);
}

// ------------------------------------------------------------------ main

async function main(): Promise<void> {
  console.log(`API_BASE=${API_BASE}`);

  // ---- 1. Health -------------------------------------------------------
  const healthRes = await getJson('/api/health');
  const health = healthRes.body;
  check('GET /api/health returns 200', healthRes.ok, `HTTP ${healthRes.status}`);
  check('health.status === "ok"', health.status === 'ok', String(health.status));
  check(
    'health.hasLiveDeployment === true',
    health.hasLiveDeployment === true,
    String(health.hasLiveDeployment),
  );

  // ---- 2. Jobs list + marker detection ---------------------------------
  const jobsRes = await getJson('/api/jobs');
  check('GET /api/jobs returns 200', jobsRes.ok, `HTTP ${jobsRes.status}`);
  const jobs = Array.isArray(jobsRes.body.jobs) ? (jobsRes.body.jobs as ApiJob[]) : [];
  check('GET /api/jobs returns a jobs array', Array.isArray(jobsRes.body.jobs), `count=${jobs.length}`);

  const goodMarkers = jobs.filter((j) => typeof j.spec === 'string' && j.spec.includes(GOOD_MARKER));
  const badMarkers = jobs.filter((j) => typeof j.spec === 'string' && j.spec.includes(BAD_MARKER));

  check(`exactly one ${GOOD_MARKER} marker job`, goodMarkers.length === 1, `found=${goodMarkers.length}`);
  check(`exactly one ${BAD_MARKER} marker job`, badMarkers.length === 1, `found=${badMarkers.length}`);

  const goodJob = goodMarkers[0] ?? null;
  const badJob = badMarkers[0] ?? null;

  if (!goodJob || !badJob) {
    finish();
    return;
  }

  console.log(`goodJob id=${goodJob.id} state=${goodJob.state}`);
  console.log(`badJob id=${badJob.id} state=${badJob.state}`);

  // ---- 3. Projected API states + tx hashes ------------------------------
  check('good job API state === Released', goodJob.state === 'Released', goodJob.state);
  check('bad job API state === Refunded', badJob.state === 'Refunded', badJob.state);

  for (const key of ['create', 'fund', 'deliver', 'autoRelease'] as const) {
    check(`good job has ${key} tx hash`, hasTxHash(goodJob.tx, key), goodJob.tx?.[key] ?? 'missing');
  }
  for (const key of ['create', 'fund', 'deliver', 'dispute', 'resolve'] as const) {
    check(`bad job has ${key} tx hash`, hasTxHash(badJob.tx, key), badJob.tx?.[key] ?? 'missing');
  }

  check(
    'bad job deliveryHash differs from specHash',
    typeof badJob.deliveryHash === 'string' &&
      typeof badJob.specHash === 'string' &&
      badJob.deliveryHash !== badJob.specHash,
    `delivery=${String(badJob.deliveryHash).slice(0, 12)}… spec=${String(badJob.specHash).slice(0, 12)}…`,
  );
  check(
    'bad job buyerRefundBps === 10000 (full buyer refund)',
    badJob.buyerRefundBps === 10000,
    String(badJob.buyerRefundBps),
  );

  // ---- 4. Independent on-chain verification -----------------------------
  let chain: SorobanChain | null = null;
  try {
    const config = loadConfig();
    const configOk = check('backend config has live deployment', config.hasLiveDeployment, `escrow=${config.escrowId || 'none'}`);
    if (configOk) {
      chain = new SorobanChain(config);

      const onChainGood = await chain.getJob(goodJob.id);
      check('good job exists on-chain', onChainGood !== null, `id=${goodJob.id}`);
      if (onChainGood) {
        check(
          'good job on-chain state === Released',
          onChainGood.state === 'Released',
          onChainGood.state,
        );
        check(
          'good job projected API state matches on-chain state',
          goodJob.state === onChainGood.state,
          `api=${goodJob.state} chain=${onChainGood.state}`,
        );
        check(
          'good job on-chain specHash matches API specHash',
          onChainGood.specHash === goodJob.specHash,
          `chain=${onChainGood.specHash.slice(0, 12)}… api=${goodJob.specHash.slice(0, 12)}…`,
        );
        check(
          'good job on-chain deliveryHash matches API deliveryHash',
          typeof goodJob.deliveryHash === 'string' && onChainGood.deliveryHash === goodJob.deliveryHash,
          `chain=${String(onChainGood.deliveryHash).slice(0, 12)}… api=${String(goodJob.deliveryHash).slice(0, 12)}…`,
        );
      }

      const onChainBad = await chain.getJob(badJob.id);
      check('bad job exists on-chain', onChainBad !== null, `id=${badJob.id}`);
      if (onChainBad) {
        check(
          'bad job on-chain state === Refunded',
          onChainBad.state === 'Refunded',
          onChainBad.state,
        );
        check(
          'bad job projected API state matches on-chain state',
          badJob.state === onChainBad.state,
          `api=${badJob.state} chain=${onChainBad.state}`,
        );
        check(
          'bad job on-chain buyerRefundBps === 10000',
          onChainBad.buyerRefundBps === 10000,
          String(onChainBad.buyerRefundBps),
        );
        check(
          'bad job on-chain deliveryHash differs from specHash',
          typeof onChainBad.deliveryHash === 'string' &&
            onChainBad.deliveryHash !== onChainBad.specHash,
          `delivery=${String(onChainBad.deliveryHash).slice(0, 12)}… spec=${onChainBad.specHash.slice(0, 12)}…`,
        );
      }
    } else {
      check(
        'on-chain verification ran',
        false,
        'backend config has no live deployment; refusing to fall back to API-only checks',
      );
    }
  } catch (err) {
    check('on-chain verification completed', false, err instanceof Error ? err.message : String(err));
  }

  // ---- 5. Receipts + timeline API ---------------------------------------
  for (const [label, job] of [
    ['good', goodJob],
    ['bad', badJob],
  ] as const) {
    const receiptsRes = await getJson(`/api/jobs/${job.id}/receipts`);
    const receipts = Array.isArray(receiptsRes.body.receipts) ? receiptsRes.body.receipts : [];
    check(
      `${label} job receipts API returns records`,
      receiptsRes.ok && receipts.length > 0,
      `HTTP ${receiptsRes.status}, receipts=${receipts.length}`,
    );

    // The indexer polls every 5s; allow a short grace period for events to land.
    let timelineEvents: unknown[] = [];
    let timelineOk = false;
    let timelineStatus = 0;
    for (let attempt = 1; attempt <= 6; attempt++) {
      const timelineRes = await getJson(`/api/jobs/${job.id}/timeline`);
      timelineStatus = timelineRes.status;
      timelineOk = timelineRes.ok;
      timelineEvents = Array.isArray(timelineRes.body.events) ? timelineRes.body.events : [];
      if (timelineOk && timelineEvents.length > 0) break;
      if (attempt < 6) await sleep(3000);
    }
    check(
      `${label} job timeline API returns indexed events`,
      timelineOk && timelineEvents.length > 0,
      `HTTP ${timelineStatus}, events=${timelineEvents.length}`,
    );
  }

  // ---- 6. Policy exists + seller allowlisted ----------------------------
  const policyRes = await getJson(`/api/policies/${encodeURIComponent(goodJob.buyer)}`);
  check('buyer policy exists', policyRes.ok, `HTTP ${policyRes.status}`);
  if (policyRes.ok) {
    const policy = (policyRes.body.policy ?? {}) as Record<string, unknown>;
    check('policy allowlistOnly === true', policy.allowlistOnly === true, String(policy.allowlistOnly));
    check('policy is not paused', policy.paused === false, String(policy.paused));
    check(
      'policy perTxCap >= job amount',
      BigInt(String(policy.perTxCap ?? '0')) >= BigInt(goodJob.amount),
      `perTxCap=${String(policy.perTxCap)} amount=${goodJob.amount}`,
    );
  }

  if (chain) {
    try {
      const allowlisted = await chain.isAllowed(goodJob.buyer, goodJob.seller);
      check('seller is allowlisted on-chain', allowlisted === true, String(allowlisted));
    } catch (err) {
      check('seller is allowlisted on-chain', false, err instanceof Error ? err.message : String(err));
    }
    try {
      const chainPolicy = await chain.getPolicy(goodJob.buyer);
      check('buyer policy exists on-chain', chainPolicy !== null, `agent=${goodJob.buyer.slice(0, 8)}…`);
      if (chainPolicy) {
        check(
          'on-chain policy allowlistOnly === true',
          chainPolicy.allowlistOnly === true,
          String(chainPolicy.allowlistOnly),
        );
        check('on-chain policy is not paused', chainPolicy.paused === false, String(chainPolicy.paused));
        check(
          'on-chain policy perTxCap >= job amount',
          chainPolicy.perTxCap >= BigInt(goodJob.amount),
          `perTxCap=${chainPolicy.perTxCap.toString()} amount=${goodJob.amount}`,
        );
      }
    } catch (err) {
      check('buyer policy exists on-chain', false, err instanceof Error ? err.message : String(err));
    }
  } else {
    check('seller is allowlisted on-chain', false, 'on-chain verification unavailable (no live chain client)');
  }

  finish();
}

function finish(): void {
  const passed = checks.filter((c) => c.pass).length;
  const failed = checks.filter((c) => !c.pass).length;
  const summary = {
    ok: failed === 0,
    timestamp: new Date().toISOString(),
    apiBase: API_BASE,
    total: checks.length,
    passed,
    failed,
    checks,
  };
  console.log(`\n=== SMOKE SUMMARY: ${passed}/${checks.length} passed, ${failed} failed ===`);
  console.log(JSON.stringify(summary, null, 2));
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(`\nERROR: ${err instanceof Error ? err.message : String(err)}`);
  console.log(
    JSON.stringify(
      { ok: false, error: err instanceof Error ? err.message : String(err), checks },
      null,
      2,
    ),
  );
  process.exit(1);
});
