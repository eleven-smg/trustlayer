/**
 * P3-T7 Smoke E2E script — verify seeded demo story from chain state.
 * 
 * Asserts:
 *   - Good job final state is Released on-chain
 *   - Bad job final state is Refunded on-chain
 *   - Projected API states match on-chain states
 *   - Policy exists
 *   - Key tx hashes present
 */

import './../backend/src/config.js';
import './../backend/src/chain.js';
import { loadConfig } from './../backend/src/config.js';
import { SorobanChain } from './../backend/src/chain.js';
import { hmacSha256 } from './../backend/src/domain.js';
import { normalizeChainJob } from './../backend/src/chain.js';

// ---- CLI / env ----
const API_BASE = (typeof process.env.API_BASE !== 'undefined' ? process.env.API_BASE : 'http://127.0.0.1:8787').replace(/\/+$/, '') + '/';
const BUYER = typeof process.env.BUYER !== 'undefined' ? process.env.BUYER : 'buyer';
const SELLER = typeof process.env.SELLER !== 'undefined' ? process.env.SELLER : 'seller';
const ARBITER = typeof process.env.ARBITER !== 'undefined' ? process.env.ARBITER : 'arbiter';

// ---- HTTP helpers ----
async function apiGet(path: string): Promise<Response> {
  return fetch(API_BASE + path, { headers: { 'Accept': 'application/json' } });
}
async function apiPost(path: string, body: object): Promise<Response> {
  return fetch(API_BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(body),
  });
}
async function apiGetJson(path: string): Promise<unknown> {
  const r = await apiGet(path);
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

// ---- SHA256 hex for bytes ----
function sha256Hex(input: string): string {
  // Node.js built-in crypto
  const crypto = require('crypto');
  return crypto.createHash('sha256').update(input).digest('hex');
}

// ---- Main ----
async function main() {
  console.log(`Using API_BASE: ${API_BASE}`);

  let pass = 0;
  let fail = 0;
  const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];

  // 1. Fetch API health
  console.log('--- Check 1: API health ---');
  const healthR = await apiGet('/api/health');
  if (!healthR.ok) {
    const txt = await healthR.text();
    checks.push({ name: 'API health', ok: false, detail: `HTTP ${r.status}: ${txt}` });
    fail++;
  } else {
    const health = await healthR.json();
    checks.push({ name: 'API health', ok: true, detail: `status=${health.status}, hasLiveDeployment=${health.hasLiveDeployment}` });
    if (health.status !== 'ok') {
      checks.push({ name: 'API health status', ok: false, detail: `Expected "ok", got "${health.status}"` });
      fail++;
    }
    if (health.hasLiveDeployment !== true) {
      checks.push({ name: 'hasLiveDeployment', ok: false, detail: 'hasLiveDeployment is not true' });
      fail++;
    }
    pass++;
  }

  // 2. Fetch jobs and locate marker jobs
  console.log('--- Check 2: Fetch jobs and locate marker jobs ---');
  const jobsR = await apiGet('/api/jobs');
  if (!jobsR.ok) {
    const txt = await jobsR.text();
    checks.push({ name: 'GET /api/jobs', ok: false, detail: `HTTP ${jobsR.status}: ${txt}` });
    fail++;
  } else {
    const jobs: any[] = await jobsR.json();
    const goodJob = jobs.find((j: any) => j.spec && j.spec.includes('[seed:good]'));
    const badJob = jobs.find((j: any) => j.spec && j.spec.includes('[seed:bad]'));

    if (!goodJob) {
      checks.push({ name: 'Good job [seed:good]', ok: false, detail: 'Not found in API jobs' });
      fail++;
    } else {
      checks.push({ name: 'Good job [seed:good]', ok: true, detail: `id=${goodJob.id}, state=${goodJob.state}` });
      pass++;
    }

    if (!badJob) {
      checks.push({ name: 'Bad job [seed:bad]', ok: false, detail: 'Not found in API jobs' });
      fail++;
    } else {
      checks.push({ name: 'Bad job [seed:bad]', ok: true, detail: `id=${badJob.id}, state=${badJob.state}` });
      pass++;
    }

    // 3. On-chain verification via SorobanChain
    console.log('--- Check 3: On-chain state verification ---');
    try {
      const config = loadConfig();
      const chain = new SorobanChain(config);

      // Verify good job on-chain
      if (goodJob) {
        const onChainGood = await chain.getJob(goodJob.id);
        if (!onChainGood) {
          checks.push({ name: `On-chain good job id=${goodJob.id}`, ok: false, detail: 'Not found on-chain' });
          fail++;
        } else {
          const onChainState = onChainGood.state;
          const apiState = goodJob.state;
          const stateMatch = onChainState === apiState;
          checks.push({ name: `On-chain good job state`, ok: stateMatch, detail: `onChain=${onChainState}, api=${apiState}` });
          if (!stateMatch) {
            fail++;
          } else {
            // Check released state
            if (onChainState !== 'Released') {
              checks.push({ name: `Good job is Released`, ok: false, detail: `Got ${onChainState}` });
              fail++;
            } else {
              checks.push({ name: `Good job is Released`, ok: true });
              pass++;
              // Check key tx hashes present
              const hasCreateTx = !!onChainGood.tx?.create;
              const hasFundTx = !!onChainGood.tx?.fund;
              const hasDeliverTx = !!onChainGood.tx?.deliver;
              checks.push({ name: `Good job has create tx hash`, ok: !!hasCreateTx, detail: hasCreateTx ? 'present' : 'missing' });
              if (hasCreateTx) pass++; else fail++;
              checks.push({ name: `Good job has fund tx hash`, ok: !!hasFundTx, detail: hasFundTx ? 'present' : 'missing' });
              if (hasFundTx) pass++; else fail++;
              checks.push({ name: `Good job has deliver tx hash`, ok: !!hasDeliverTx, detail: hasDeliverTx ? 'present' : 'missing' });
              if (hasDeliverTx) pass++; else fail++;
            }
          }
          // Also check projected states match
          checks.push({ name: `Projected good job state matches API`, ok: apiState === goodJob.state });
          if (apiState === goodJob.state) pass++; else fail++;
        }
      }

      // Verify bad job on-chain
      if (badJob) {
        const onChainBad = await chain.getJob(badJob.id);
        if (!onChainBad) {
          checks.push({ name: `On-chain bad job id=${badJob.id}`, ok: false, detail: 'Not found on-chain' });
          fail++;
        } else {
          const onChainState = onChainBad.state;
          const apiState = badJob.state;
          const stateMatch = onChainState === apiState;
          checks.push({ name: `On-chain bad job state`, ok: stateMatch, detail: `onChain=${onChainState}, api=${apiState}` });
          if (!stateMatch) {
            fail++;
          } else {
            // Check refunded state
            if (onChainState !== 'Refunded') {
              checks.push({ name: `Bad job is Refunded`, ok: false, detail: `Got ${onChainState}` });
              fail++;
            } else {
              checks.push({ name: `Bad job is Refunded`, ok: true });
              pass++;
              // Check key tx hashes present
              const hasCreateTx = !!onChainBad.tx?.create;
              const hasFundTx = !!onChainBad.tx?.fund;
              const hasDeliverTx = !!onChainBad.tx?.deliver;
              const hasResolveTx = !!onChainBad.tx?.resolve;
              checks.push({ name: `Bad job has create tx hash`, ok: !!hasCreateTx, detail: hasCreateTx ? 'present' : 'missing' });
              if (hasCreateTx) pass++; else fail++;
              checks.push({ name: `Bad job has fund tx hash`, ok: !!hasFundTx, detail: hasFundTx ? 'present' : 'missing' });
              if (hasFundTx) pass++; else fail++;
              checks.push({ name: `Bad job has deliver tx hash`, ok: !!hasDeliverTx, detail: hasDeliverTx ? 'present' : 'missing' });
              if (hasDeliverTx) pass++; else fail++;
              checks.push({ name: `Bad job has resolve tx hash`, ok: !!hasResolveTx, detail: hasResolveTx ? 'present' : 'missing' });
              if (hasResolveTx) pass++; else fail++;
            }
          }
          // Also check projected states match
          checks.push({ name: `Projected bad job state matches API`, ok: apiState === badJob.state });
          if (apiState === badJob.state) pass++; else fail++;
        }
      }
    } catch (err: any) {
      checks.push({ name: 'On-chain verification', ok: false, detail: err.message });
      fail++;
    }

    // 4. Check receipts/timeline API returns records if applicable
    console.log('--- Check 4: Receipts and timeline ---');
    if (goodJob) {
      const timelineR = await apiGet(`/api/jobs/${goodJob.id}/timeline`);
      if (timelineR.ok) {
        const timeline = await timelineR.json();
        checks.push({ name: `Timeline for good job id=${goodJob.id}`, ok: timeline.events.length > 0, detail: `events=${timeline.events.length}` });
        if (timeline.events.length > 0) pass++; else { fail++; checks.push({ name: 'Timeline events', ok: false, detail: 'no events' }); }
      } else {
        checks.push({ name: `Timeline for good job id=${goodJob.id}`, ok: false, detail: `HTTP ${timelineR.status}` });
        fail++;
      }

      const receiptsR = await apiGet(`/api/jobs/${goodJob.id}/receipts`);
      if (receiptsR.ok) {
        const receipts = await receiptsR.json();
        checks.push({ name: `Receipts for good job id=${goodJob.id}`, ok: receipts.receipts.length > 0, detail: `receipts=${receipts.receipts.length}` });
        if (receipts.receipts.length > 0) pass++; else { fail++; }
      } else {
        checks.push({ name: `Receipts for good job id=${goodJob.id}`, ok: false, detail: `HTTP ${receiptsR.status}` });
        fail++;
      }
    }

    if (badJob) {
      const timelineR = await apiGet(`/api/jobs/${badJob.id}/timeline`);
      if (timelineR.ok) {
        const timeline = await timelineR.json();
        checks.push({ name: `Timeline for bad job id=${badJob.id}`, ok: timeline.events.length > 0, detail: `events=${timeline.events.length}` });
        if (timeline.events.length > 0) pass++; else { fail++; }
      } else {
        checks.push({ name: `Timeline for bad job id=${badJob.id}`, ok: false, detail: `HTTP ${timelineR.status}` });
        fail++;
      }
    }

    // 5. Assert policy exists
    console.log('--- Check 5: Policy exists ---');
    const policyR = await apiGet(`/api/policies/${BUYER}`);
    if (policyR.ok) {
      const policy = await policyR.json();
      checks.push({ name: `Policy for buyer ${BUYER}`, ok: true, detail: `perTxCap=${policy.perTxCap}, allowlistOnly=${policy.allowlistOnly}` });
      pass++;
    } else {
      const txt = await policyR.text();
      checks.push({ name: `Policy for buyer ${BUYER}`, ok: false, detail: `HTTP ${policyR.status}: ${txt}` });
      fail++;
    }
  }

  // 6. Print PASS/FAIL per assertion and JSON summary; exit code 1 on any failure
  console.log('\n=== SMOKE E2E CHECKS ===');
  for (const c of checks) {
    const symbol = c.ok ? 'PASS' : 'FAIL';
    console.log(`${symbol}: ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
    if (c.ok) pass++; else fail++;
  }

  console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);

  if (fail > 0) {
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});