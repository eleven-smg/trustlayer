/**
 * P3-T7 Seed script — idempotent seeder driving REAL API.
 * 
 * Drives the backend API through a full lifecycle for two marker jobs:
 *   [seed:good]  → auto-release → Released
 *   [seed:bad]   → dispute+resolve → Refunded
 * 
 * Idempotent: on second run, detects existing marker jobs via GET /api/jobs
 * and skips/advances them safely. Prints a JSON summary.
 */

import './../backend/src/config.js';
import './../backend/src/chain.js';
import { SorobanChain, type CreateJobChainInput } from './../backend/src/chain.js';
import { loadConfig } from './../backend/src/config.js';
import { hmacSha256 } from './../backend/src/domain.js';

// ---- CLI / env ----
const API_BASE = (typeof process.env.API_BASE !== 'undefined' ? process.env.API_BASE : 'http://127.0.0.1:8787').replace(/\/+$/, '') + '/';
const BUYER = typeof process.env.BUYER !== 'undefined' ? process.env.BUYER : 'buyer';
const SELLER = typeof process.env.SELLER !== 'undefined' ? process.env.SELLER : 'seller';
const ARBITER = typeof process.env.ARBITER !== 'undefined' ? process.env.ARBITER : 'arbiter';
const CHALLENGE_WINDOW = typeof process.env.SEED_CHALLENGE_WINDOW !== 'undefined'
  ? Number(process.env.SEED_CHALLENGE_WINDOW)
  : 60; // minimum is 60s per backend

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
async function apiPut(path: string, body: object): Promise<Response> {
  return fetch(API_BASE + path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function apiGetJson(path: string): Promise<unknown> {
  const r = await apiGet(path);
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

// ---- Policy helpers ----
async function ensurePolicy(buyer: string, perTxCap: bigint, dailyCap: bigint, allowlistOnly: boolean): Promise<void> {
  const r = await apiPut(`/api/policies/${buyer}`, { perTxCap, dailyCap, allowlistOnly });
  if (!r.ok) {
    const txt = await r.text();
    console.error(`PUT /api/policies/${buyer} failed: ${r.status} ${txt}`);
    process.exit(1);
  }
  const data = await r.json();
  console.log(`Policy set: perTxCap=${data.perTxCap}, dailyCap=${data.dailyCap}, allowlistOnly=${data.allowlistOnly}`);
}

async function ensureSellerAllowlisted(buyer: string, seller: string): Promise<void> {
  const r = await apiPost(`/api/policies/${buyer}/allowlist`, { allowed: true, seller });
  if (!r.ok) {
    const txt = await r.text();
    console.error(`POST /api/policies/${buyer}/allowlist failed: ${r.status} ${txt}`);
    process.exit(1);
  }
  const data = await r.json();
  console.log(`Seller ${data.seller} allowlisted for agent ${data.agent}`);
}

// ---- Job marker detection ----
function hasSpecText(jobs: any[], text: string): boolean {
  return jobs.some((j: any) => j.spec && j.spec.includes(text));
}

// ---- Main seeder ----
async function main() {
  console.log(`Using API_BASE: ${API_BASE}`);
  console.log(`Challenge window: ${CHALLENGE_WINDOW}s`);

  // 1. Wait/verify GET /api/health hasLiveDeployment true
  let health: any;
  let attempts = 0;
  while (attempts < 10) {
    const r = await apiGet('/api/health');
    if (!r.ok) {
      console.error(`GET /api/health failed: ${r.status}`);
      process.exit(1);
    }
    health = await r.json();
    if (health?.hasLiveDeployment) break;
    attempts++;
    await new Promise(r => setTimeout(r, 2000));
  }
  if (!health?.hasLiveDeployment) {
    console.error('Health check: hasLiveDeployment is not true after retries. Response:', health);
    process.exit(1);
  }
  console.log('Health check passed: hasLiveDeployment=true');

  // 2. Ensure policy + allowlist
  const perTxCap = BigInt(100000); // >= job amount 100000
  const dailyCap = BigInt(500000);
  await ensurePolicy(BUYER, perTxCap, dailyCap, true);
  await ensureSellerAllowlisted(BUYER, SELLER);

  // 3. Fetch existing jobs for idempotency
  const jobsResp = await apiGet('/api/jobs');
  if (!jobsResp.ok) {
    console.error(`GET /api/jobs failed: ${jobsResp.status}`);
    process.exit(1);
  }
  const allJobs: any[] = await jobsResp.json();

  const goodJob = allJobs.find((j: any) => j.spec && j.spec.includes('[seed:good]'));
  const badJob = allJobs.find((j: any) => j.spec && j.spec.includes('[seed:bad]'));

  // ---- Good job lifecycle ----
  if (goodJob) {
    console.log(`Good job already exists: id=${goodJob.id}, state=${goodJob.state}`);
    if (goodJob.state === 'Released' || goodJob.state === 'Refunded') {
      console.log('Good job already final — skipping');
    } else {
      // Advance intermediate job to final
      if (goodJob.state === 'Created' || goodJob.state === 'Funded' || goodJob.state === 'Delivered') {
        // If funded/delivered but not yet auto-released, we need to auto-release
        if (goodJob.state === 'Delivered' || (goodJob.state === 'Funded' && goodJob.deliveredAt > 0)) {
          // Check if deliver already done; if not, deliver first
          if (!goodJob.deliveryHash) {
            // Deliver with [seed:good] payload
            const payload = `TrustLayer seed good delivery: [seed:good] at ${new Date().toISOString()}`;
            const deliveryHash = hmacSha256(payload);
            // Actually, the deliver API expects deliveryHash hex. Let's use sha256 of payload.
            // The backend delivers payload internally when payload string is sent.
            // We'll send payload to let the server compute deliveryHash.
            // But we need to check what the deliver endpoint expects.
            // From routes.ts: if body.payload is string, it computes deliveryHash = sha256Hex(payload)
            // and signs receipt. Let's use that path.
            console.log(`Delivering good job ${goodJob.id} with payload`);
            const delR = await apiPost(`/api/jobs/${goodJob.id}/deliver`, { payload });
            if (!delR.ok) {
              const txt = await delR.text();
              console.error(`Deliver failed: ${txt}`);
              process.exit(1);
            }
            console.log(`Delivered good job ${goodJob.id}`);
            await new Promise(r => setTimeout(r, 1000));
          }
          // Now auto-release
          console.log(`Auto-releasing good job ${goodJob.id}`);
          const autoR = await apiPost(`/api/jobs/${goodJob.id}/auto-release`);
          if (!autoR.ok) {
            const txt = await autoR.text();
            console.error(`Auto-release failed: ${txt}`);
            process.exit(1);
          }
          console.log(`Auto-released good job ${goodJob.id}`);
          await new Promise(r => setTimeout(r, 1000));
        } else if (goodJob.state === 'Funded') {
          // Need to deliver
          const payload = `TrustLayer seed good delivery: [seed:good] at ${new Date().toISOString()}`;
          const delR = await apiPost(`/api/jobs/${goodJob.id}/deliver`, { payload });
          if (!delR.ok) {
            const txt = await delR.text();
            console.error(`Deliver failed: ${txt}`);
            process.exit(1);
          }
          console.log(`Delivered good job ${goodJob.id}`);
          await new Promise(r => setTimeout(r, 1000));
          // Wait for challenge window before auto-release
          console.log(`Waiting ${CHALLENGE_WINDOW}s challenge window...`);
          await new Promise(r => setTimeout(r, CHALLENGE_WINDOW + 5));
          const autoR = await apiPost(`/api/jobs/${goodJob.id}/auto-release`);
          if (!autoR.ok) {
            const txt = await autoR.text();
            console.error(`Auto-release failed: ${txt}`);
            process.exit(1);
          }
          console.log(`Auto-released good job ${goodJob.id}`);
        }
      }
    }
  } else {
    // Create good job
    const now = Math.floor(Date.now() / 1000);
    const deadline = now + 3600; // 1 hour from now

    // Create job via API
    const createBody: CreateJobChainInput = {
      buyer: BUYER,
      seller: SELLER,
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC', // TUSD from testnet
      amount: BigInt(10000),
      deadline,
      challengeWindow: CHALLENGE_WINDOW,
      arbiter: ARBITER,
      spec: '[seed:good]',
    };
    // We need specHash too - the API computes it if not provided, but chain.createJob needs it.
    // Let's rely on the API endpoint which computes specHash from spec string.
    // Actually looking at routes.ts, the /api/jobs POST computes specHash from spec if not provided.
    // But chain.createJob needs specHash. Let's compute it.
    // Actually, the API route handles specHash computation internally. Let's just POST to /api/jobs.
    
    // Rebuild createBody without specHash since the API computes it
    const apiCreateBody = {
      buyer: BUYER,
      seller: SELLER,
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC',
      amount: 10000,
      deadline,
      challengeWindow: CHALLENGE_WINDOW,
      arbiter: ARBITER,
      spec: '[seed:good]',
    };

    const createR = await apiPost('/api/jobs', apiCreateBody);
    if (!createR.ok) {
      const txt = await createR.text();
      console.error(`CREATE job failed: ${txt}`);
      process.exit(1);
    }
    const created = await createR.json();
    const goodJobId = created.jobId || created.id;
    console.log(`Created good job id=${goodJobId}`);

    // Fund job
    const fundR = await apiPost(`/api/jobs/${goodJobId}/fund`, {});
    if (!fundR.ok) {
      const txt = await fundR.text();
      console.error(`Fund job failed: ${txt}`);
      process.exit(1);
    }
    console.log(`Funded good job id=${goodJobId}`);

    // Deliver good job with [seed:good] payload
    const goodPayload = `TrustLayer seed good delivery: [seed:good] at ${new Date().toISOString()}`;
    const delR = await apiPost(`/api/jobs/${goodJobId}/deliver`, { payload: goodPayload });
    if (!delR.ok) {
      const txt = await delR.text();
      console.error(`Deliver good job failed: ${txt}`);
      process.exit(1);
    }
    console.log(`Delivered good job id=${goodJobId}`);
    await new Promise(r => setTimeout(r, 1000));

    // Wait challenge window before auto-release
    console.log(`Waiting ${CHALLENGE_WINDOW}s challenge window...`);
    await new Promise(r => setTimeout(r, CHALLENGE_WINDOW + 5));

    // Auto-release good job
    const autoR = await apiPost(`/api/jobs/${goodJobId}/auto-release`, {});
    if (!autoR.ok) {
      const txt = await autoR.text();
      console.error(`Auto-release good job failed: ${txt}`);
      process.exit(1);
    }
    console.log(`Auto-released good job id=${goodJobId}`);

    // Update job spec marker in DB / store so smoke can find it
    // The API stores the spec; we already set it during create
  }

  // ---- Bad job lifecycle ----
  if (badJob) {
    console.log(`Bad job already exists: id=${badJob.id}, state=${badJob.state}`);
    if (badJob.state === 'Released' || badJob.state === 'Refunded') {
      console.log('Bad job already final — skipping');
    } else {
      // Advance intermediate job to final (refunded)
      if (badJob.state === 'Created' || badJob.state === 'Funded' || badJob.state === 'Delivered') {
        // Deliver with a payload that does NOT match the spec hash
        const badPayload = `TrustLayer seed bad delivery: [seed:bad] wrong payload at ${new Date().toISOString()}`;
        const delR = await apiPost(`/api/jobs/${badJob.id}/deliver`, { payload: badPayload });
        if (!delR.ok) {
          const txt = await delR.text();
          console.error(`Deliver bad job failed: ${txt}`);
          process.exit(1);
        }
        console.log(`Delivered bad job id=${badJob.id} with mismatched payload`);
        await new Promise(r => setTimeout(r, 1000));

        // Buyer dispute
        // Compute reason hash from the reason text
        const reasonText = `Buyer dispute: delivery does not match spec [seed:bad]`;
        const reasonHash = hmacSha256(reasonText); // Actually use sha256
        // Wait, domain.ts has sha256Hex - but it's not exported. Let's compute it ourselves.
        // Actually, the API endpoint POST /jobs/:id/dispute accepts either reasonHash (64 hex) or reason string.
        // Let's send the reason string.
        const disputeR = await apiPost(`/api/jobs/${badJob.id}/dispute`, { reason: reasonText });
        if (!disputeR.ok) {
          const txt = await disputeR.text();
          console.error(`Dispute bad job failed: ${txt}`);
          process.exit(1);
        }
        console.log(`Disputed bad job id=${badJob.id}`);

        // Arbiter resolve with buyerRefundBps 10000 → Refunded
        const resolveR = await apiPost(`/api/jobs/${badJob.id}/resolve`, { buyerRefundBps: 10000 });
        if (!resolveR.ok) {
          const txt = await resolveR.text();
          console.error(`Resolve bad job failed: ${txt}`);
          process.exit(1);
        }
        console.log(`Resolved bad job id=${badJob.id} → Refunded`);
      }
    }
  } else {
    // Create bad job
    const now = Math.floor(Date.now() / 1000);
    const deadline = now + 3600; // 1 hour from now

    // Create job via API
    const apiCreateBody = {
      buyer: BUYER,
      seller: SELLER,
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC',
      amount: 10000,
      deadline,
      challengeWindow: CHALLENGE_WINDOW,
      arbiter: ARBITER,
      spec: '[seed:bad]',
    };

    const createR = await apiPost('/api/jobs', apiCreateBody);
    if (!createR.ok) {
      const txt = await createR.text();
      console.error(`CREATE bad job failed: ${txt}`);
      process.exit(1);
    }
    const created = await createR.json();
    const badJobId = created.jobId || created.id;
    console.log(`Created bad job id=${badJobId}`);

    // Fund job
    const fundR = await apiPost(`/api/jobs/${badJobId}/fund`, {});
    if (!fundR.ok) {
      const txt = await fundR.text();
      console.error(`Fund bad job failed: ${txt}`);
      process.exit(1);
    }
    console.log(`Funded bad job id=${badJobId}`);

    // Deliver bad job with a payload that does NOT match the spec hash
    const badPayload = `TrustLayer seed bad delivery: [seed:bad] wrong payload at ${new Date().toISOString()}`;
    const delR = await apiPost(`/api/jobs/${badJobId}/deliver`, { payload: badPayload });
    if (!delR.ok) {
      const txt = await delR.text();
      console.error(`Deliver bad job failed: ${txt}`);
      process.exit(1);
    }
    console.log(`Delivered bad job id=${badJobId} with mismatched payload`);
    await new Promise(r => setTimeout(r, 1000));

    // Buyer dispute with reason
    const reasonText = `Buyer dispute: delivery does not match spec [seed:bad]`;
    const disputeR = await apiPost(`/api/jobs/${badJobId}/dispute`, { reason: reasonText });
    if (!disputeR.ok) {
      const txt = await disputeR.text();
      console.error(`Dispute bad job failed: ${txt}`);
      process.exit(1);
    }
    console.log(`Disputed bad job id=${badJobId}`);

    // Arbiter resolve with buyerRefundBps 10000 → Refunded
    const resolveR = await apiPost(`/api/jobs/${badJobId}/resolve`, { buyerRefundBps: 10000 });
    if (!resolveR.ok) {
      const txt = await resolveR.text();
      console.error(`Resolve bad job failed: ${txt}`);
      process.exit(1);
    }
    console.log(`Resolved bad job id=${badJobId} → Refunded`);
  }

  // ---- Idempotency proof: count marker jobs ----
  // Re-fetch jobs and count markers
  const finalJobsResp = await apiGet('/api/jobs');
  if (!finalJobsResp.ok) {
    console.error(`GET /api/jobs final count failed: ${finalJobsResp.status}`);
    process.exit(1);
  }
  const finalJobs: any[] = await finalJobsResp.json();
  const finalGood = finalJobs.filter((j: any) => j.spec && j.spec.includes('[seed:good]')).length;
  const finalBad = finalJobs.filter((j: any) => j.spec && j.spec.includes('[seed:bad]')).length;

  // Count all jobs with marker specs
  // Also check tx hashes for summary
  const summary = {
    timestamp: new Date().toISOString(),
    apiBase: API_BASE,
    challengeWindowSec: CHALLENGE_WINDOW,
    hasLiveDeployment: health?.hasLiveDeployment ?? false,
    goodJob: { id: goodJob ? goodJob.id : null, state: goodJob ? goodJob.state : null },
    badJob: { id: badJob ? badJob.id : null, state: badJob ? badJob.state : null },
    markerCounts: { good: finalGood, bad: finalBad },
    idempotent: finalGood <= 1 && finalBad <= 1, // second run should not duplicate
  };

  console.log('\n=== SEED SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));

  // Exit 0 on success
  process.exit(0);
}

main().catch((err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});