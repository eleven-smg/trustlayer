/**
 * TrustLayer P3-T7 — Idempotent seed script (drives the REAL HTTP API).
 *
 * What it does:
 *   1. Waits for GET /api/health with hasLiveDeployment=true.
 *   2. Creates/updates the buyer's on-chain policy via PUT /api/policies/<buyer>
 *      (perTxCap 100000, dailyCap 500000, allowlistOnly true) and allowlists the
 *      seller via POST /api/policies/<buyer>/allowlist.
 *   3. Seeds exactly two marker jobs identified by their spec text:
 *        - [seed:good] : create -> fund -> deliver -> wait challenge window -> auto-release => Released
 *        - [seed:bad]  : create -> fund -> deliver mismatched payload -> dispute -> resolve(10000 bps) => Refunded
 *   4. Idempotent: existing marker jobs are detected via GET /api/jobs and never
 *      duplicated. Final marker jobs are skipped; intermediate ones are advanced
 *      safely to their intended final state.
 *   5. Prints a JSON summary (job ids, states, tx hashes, idempotency proof).
 *      Any unexpected non-2xx API response prints the response and exits non-zero.
 *
 * Run:  API_BASE=http://127.0.0.1:8795 npx tsx scripts/seed.ts
 */

import { loadConfig } from '../backend/src/config.js';

// ------------------------------------------------------------------ config

const API_BASE = (process.env.API_BASE ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
const GOOD_MARKER = '[seed:good]';
const BAD_MARKER = '[seed:bad]';
const JOB_AMOUNT = '10000'; // 0.001 TUSD (7 decimals) in base units
const PER_TX_CAP = '100000';
const DAILY_CAP = '500000';

function resolveChallengeWindow(): number {
  const raw = process.env.SEED_CHALLENGE_WINDOW;
  if (raw === undefined || raw === '') return 60;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 60) {
    throw new Error(`SEED_CHALLENGE_WINDOW must be an integer >= 60 (backend minimum), got "${raw}"`);
  }
  return n;
}

const CHALLENGE_WINDOW = resolveChallengeWindow();
// Extra headroom beyond the contract window: the Soroban simulator evaluates
// against the latest closed ledger timestamp, which can trail wall-clock time.
const CHALLENGE_MARGIN_SEC = 10;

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

interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

class ApiError extends Error {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
    readonly bodyText: string,
  ) {
    super(`${method} ${path} returned HTTP ${status}: ${bodyText}`);
    this.name = 'ApiError';
  }
}

// ------------------------------------------------------------------ HTTP

async function request(method: string, path: string, body?: unknown): Promise<ApiResult> {
  const res = await fetch(API_BASE + path, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new ApiError(method, path, res.status, text);
  }
  let parsed: Record<string, unknown> = {};
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { raw: text };
    }
  }
  return { status: res.status, body: parsed };
}

const GET = (path: string) => request('GET', path);
const POST = (path: string, body: unknown = {}) => request('POST', path, body);
const PUT = (path: string, body: unknown) => request('PUT', path, body);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------------------ helpers

function requireTxHash(body: Record<string, unknown>, label: string): string {
  const hash = body.txHash ?? body.hash;
  if (typeof hash !== 'string' || hash.length === 0) {
    throw new Error(`${label}: API response did not include a tx hash: ${JSON.stringify(body)}`);
  }
  return hash;
}

async function getJobs(): Promise<ApiJob[]> {
  const res = await GET('/api/jobs');
  const jobs = res.body.jobs;
  if (!Array.isArray(jobs)) {
    throw new Error(`GET /api/jobs: unexpected response shape: ${JSON.stringify(res.body)}`);
  }
  return jobs as ApiJob[];
}

async function getJob(jobId: number): Promise<ApiJob> {
  const res = await GET(`/api/jobs/${jobId}`);
  const job = res.body.job as ApiJob | undefined;
  if (!job) throw new Error(`GET /api/jobs/${jobId}: missing job in response`);
  return job;
}

/** Wait until the on-chain challenge window has safely elapsed since delivery. */
async function waitForChallengeWindow(jobId: number): Promise<void> {
  for (;;) {
    const job = await getJob(jobId);
    if (job.state !== 'Delivered' && job.state !== 'Funded') return;
    if (job.deliveredAt > 0) {
      const unlockAt = job.deliveredAt + job.challengeWindow + CHALLENGE_MARGIN_SEC;
      const now = Math.floor(Date.now() / 1000);
      if (now >= unlockAt) return;
      const waitMs = Math.min(5000, (unlockAt - now) * 1000);
      console.log(
        `Waiting for challenge window on job ${jobId}: ${unlockAt - now}s remaining (deliveredAt=${job.deliveredAt}, window=${job.challengeWindow}s)`,
      );
      await sleep(Math.max(1000, waitMs));
    } else {
      await sleep(2000);
    }
  }
}

function isChallengeWindowActive(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  try {
    const parsed = JSON.parse(err.bodyText) as {
      details?: { contractError?: string; contractCode?: number };
      error?: string;
    };
    return parsed.details?.contractError === 'ChallengeWindowActive' || parsed.details?.contractCode === 10;
  } catch {
    return /ChallengeWindowActive/i.test(err.bodyText);
  }
}

/** Call auto-release; retry briefly if the on-chain ledger clock is still inside the window. */
async function autoReleaseWhenReady(jobId: number): Promise<ApiResult> {
  const maxAttempts = 12;
  for (let attempt = 1; ; attempt++) {
    try {
      return await POST(`/api/jobs/${jobId}/auto-release`);
    } catch (err) {
      if (attempt < maxAttempts && isChallengeWindowActive(err)) {
        console.log(
          `[good] auto-release not yet allowed on-chain (attempt ${attempt}/${maxAttempts}); retrying in 3s...`,
        );
        await sleep(3000);
        continue;
      }
      throw err;
    }
  }
}

// ------------------------------------------------------------------ main

async function main(): Promise<void> {
  console.log(`API_BASE=${API_BASE}`);
  console.log(`challengeWindow=${CHALLENGE_WINDOW}s`);

  // ---- 1. Health check -------------------------------------------------
  let health: Record<string, unknown> = {};
  let healthy = false;
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      const res = await GET('/api/health');
      health = res.body;
      if (res.body.hasLiveDeployment === true) {
        healthy = true;
        break;
      }
    } catch (err) {
      if (attempt === 15) throw err;
    }
    console.log(`Health not ready (attempt ${attempt}); waiting 2s...`);
    await sleep(2000);
  }
  if (!healthy) {
    throw new Error(`GET /api/health never reported hasLiveDeployment=true: ${JSON.stringify(health)}`);
  }
  console.log(
    `Health OK: status=${String(health.status)} network=${String(health.network)} hasLiveDeployment=${String(health.hasLiveDeployment)}`,
  );

  // ---- Resolve the deployment signer addresses (public keys only) ------
  const config = loadConfig();
  const buyer = config.signers.buyer.publicKey();
  const seller = config.signers.seller.publicKey();
  const arbiter = config.signers.arbiter.publicKey();
  console.log(`buyer=${buyer}`);
  console.log(`seller=${seller}`);
  console.log(`arbiter=${arbiter}`);

  // ---- 2. Policy + allowlist -------------------------------------------
  console.log('\n[policy] PUT /api/policies/<buyer>');
  const policyRes = await PUT(`/api/policies/${buyer}`, {
    perTxCap: PER_TX_CAP,
    dailyCap: DAILY_CAP,
    allowlistOnly: true,
  });
  const policyTxHash = requireTxHash(policyRes.body, 'PUT policy');
  console.log(`[policy] tx=${policyTxHash}`);

  console.log('[policy] POST /api/policies/<buyer>/allowlist');
  const allowRes = await POST(`/api/policies/${buyer}/allowlist`, { seller, allowed: true });
  const allowTxHash = requireTxHash(allowRes.body, 'POST allowlist');
  console.log(`[policy] allowlist tx=${allowTxHash}`);

  const policyCheck = await GET(`/api/policies/${buyer}`);
  const policy = (policyCheck.body.policy ?? {}) as Record<string, unknown>;
  console.log(
    `[policy] verified: perTxCap=${String(policy.perTxCap)} dailyCap=${String(policy.dailyCap)} allowlistOnly=${String(policy.allowlistOnly)} paused=${String(policy.paused)}`,
  );

  // ---- 3. Snapshot existing jobs (idempotency detection) ----------------
  const jobsBefore = await getJobs();
  const goodMarkersBefore = jobsBefore.filter((j) => typeof j.spec === 'string' && j.spec.includes(GOOD_MARKER));
  const badMarkersBefore = jobsBefore.filter((j) => typeof j.spec === 'string' && j.spec.includes(BAD_MARKER));
  console.log(
    `\n[jobs] before: total=${jobsBefore.length} goodMarkers=${goodMarkersBefore.length} badMarkers=${badMarkersBefore.length}`,
  );
  if (goodMarkersBefore.length > 1) {
    throw new Error(
      `Found ${goodMarkersBefore.length} existing ${GOOD_MARKER} marker jobs (ids=${goodMarkersBefore
        .map((j) => j.id)
        .join(', ')}); refusing to guess which one is canonical`,
    );
  }
  if (badMarkersBefore.length > 1) {
    throw new Error(
      `Found ${badMarkersBefore.length} existing ${BAD_MARKER} marker jobs (ids=${badMarkersBefore
        .map((j) => j.id)
        .join(', ')}); refusing to guess which one is canonical`,
    );
  }

  // ---- 4. Good job: auto-release path => Released ------------------------
  let goodJob = goodMarkersBefore[0] ?? null;
  let goodCreated = false;

  if (goodJob) {
    console.log(`\n[good] found existing marker job id=${goodJob.id} state=${goodJob.state}`);
  } else {
    console.log('\n[good] no marker job found — creating');
    const now = Math.floor(Date.now() / 1000);
    const createRes = await POST('/api/jobs', {
      buyer,
      seller,
      arbiter,
      amount: JOB_AMOUNT,
      deadline: now + 3600,
      challengeWindow: CHALLENGE_WINDOW,
      spec: `${GOOD_MARKER} Deliver the TrustLayer seed good delivery artifact.`,
    });
    const createdJob = createRes.body.job as ApiJob | undefined;
    if (!createdJob || typeof createdJob.id !== 'number') {
      throw new Error(`POST /api/jobs (good): missing job in response: ${JSON.stringify(createRes.body)}`);
    }
    goodJob = createdJob;
    goodCreated = true;
    console.log(
      `[good] created id=${goodJob.id} createTx=${String(createRes.body.txHash ?? createRes.body.hash)}`,
    );
  }

  // Advance good job to Released (via fund -> deliver -> auto-release).
  if (goodJob.state === 'Released') {
    console.log(`[good] id=${goodJob.id} already Released — skipping`);
  } else {
    if (goodJob.state === 'Created') {
      const fundRes = await POST(`/api/jobs/${goodJob.id}/fund`);
      console.log(`[good] fund tx=${requireTxHash(fundRes.body, 'fund good')}`);
    } else if (goodJob.state !== 'Funded' && goodJob.state !== 'Delivered') {
      throw new Error(`[good] id=${goodJob.id} is in unexpected state "${goodJob.state}"; refusing to touch it`);
    }

    const current = await getJob(goodJob.id);
    if (current.state === 'Funded') {
      const payload = `TrustLayer seed good delivery: ${GOOD_MARKER} completed artifact for job ${goodJob.id}`;
      const deliverRes = await POST(`/api/jobs/${goodJob.id}/deliver`, { payload });
      console.log(`[good] deliver tx=${requireTxHash(deliverRes.body, 'deliver good')}`);
    }

    const afterDeliver = await getJob(goodJob.id);
    if (afterDeliver.state === 'Delivered') {
      await waitForChallengeWindow(goodJob.id);
      const autoRes = await autoReleaseWhenReady(goodJob.id);
      console.log(`[good] auto-release tx=${requireTxHash(autoRes.body, 'auto-release good')}`);
    } else if (afterDeliver.state !== 'Released') {
      throw new Error(`[good] id=${goodJob.id} is in unexpected state "${afterDeliver.state}" after deliver`);
    }
  }

  const goodFinal = await getJob(goodJob.id);
  if (goodFinal.state !== 'Released') {
    throw new Error(`[good] id=${goodFinal.id} expected Released, got "${goodFinal.state}"`);
  }
  console.log(`[good] final id=${goodFinal.id} state=${goodFinal.state}`);

  // ---- 5. Bad job: mismatched delivery -> dispute -> resolve => Refunded --
  let badJob = badMarkersBefore[0] ?? null;
  let badCreated = false;

  if (badJob) {
    console.log(`\n[bad] found existing marker job id=${badJob.id} state=${badJob.state}`);
  } else {
    console.log('\n[bad] no marker job found — creating');
    const now = Math.floor(Date.now() / 1000);
    const createRes = await POST('/api/jobs', {
      buyer,
      seller,
      arbiter,
      amount: JOB_AMOUNT,
      deadline: now + 3600,
      challengeWindow: CHALLENGE_WINDOW,
      spec: `${BAD_MARKER} Deliver the TrustLayer seed bad delivery artifact (agreed spec).`,
    });
    const createdJob = createRes.body.job as ApiJob | undefined;
    if (!createdJob || typeof createdJob.id !== 'number') {
      throw new Error(`POST /api/jobs (bad): missing job in response: ${JSON.stringify(createRes.body)}`);
    }
    badJob = createdJob;
    badCreated = true;
    console.log(
      `[bad] created id=${badJob.id} createTx=${String(createRes.body.txHash ?? createRes.body.hash)}`,
    );
  }

  if (badJob.state === 'Refunded') {
    console.log(`[bad] id=${badJob.id} already Refunded — skipping`);
  } else {
    if (badJob.state === 'Created') {
      const fundRes = await POST(`/api/jobs/${badJob.id}/fund`);
      console.log(`[bad] fund tx=${requireTxHash(fundRes.body, 'fund bad')}`);
    } else if (
      badJob.state !== 'Funded' &&
      badJob.state !== 'Delivered' &&
      badJob.state !== 'Disputed'
    ) {
      throw new Error(`[bad] id=${badJob.id} is in unexpected state "${badJob.state}"; refusing to touch it`);
    }

    const current = await getJob(badJob.id);
    if (current.state === 'Funded') {
      const wrongPayload = `TrustLayer seed bad delivery: WRONG ITEM — this payload clearly does not match the agreed spec ${BAD_MARKER} (job ${badJob.id})`;
      const deliverRes = await POST(`/api/jobs/${badJob.id}/deliver`, { payload: wrongPayload });
      console.log(`[bad] deliver tx=${requireTxHash(deliverRes.body, 'deliver bad')}`);
    }

    const afterDeliver = await getJob(badJob.id);
    if (afterDeliver.state === 'Delivered') {
      const reason = `Buyer dispute: delivered payload does not match the agreed spec ${BAD_MARKER}`;
      const disputeRes = await POST(`/api/jobs/${badJob.id}/dispute`, { reason });
      console.log(`[bad] dispute tx=${requireTxHash(disputeRes.body, 'dispute bad')}`);
    }

    const afterDispute = await getJob(badJob.id);
    if (afterDispute.state === 'Disputed') {
      const resolveRes = await POST(`/api/jobs/${badJob.id}/resolve`, { buyerRefundBps: 10000 });
      console.log(`[bad] resolve tx=${requireTxHash(resolveRes.body, 'resolve bad')}`);
    }
  }

  const badFinal = await getJob(badJob.id);
  if (badFinal.state !== 'Refunded') {
    throw new Error(`[bad] id=${badFinal.id} expected Refunded, got "${badFinal.state}"`);
  }
  if (badFinal.deliveryHash && badFinal.deliveryHash === badFinal.specHash) {
    throw new Error(`[bad] id=${badFinal.id} deliveryHash unexpectedly equals specHash`);
  }
  console.log(`[bad] final id=${badFinal.id} state=${badFinal.state}`);

  // ---- 6. Idempotency proof + summary -----------------------------------
  const jobsAfter = await getJobs();
  const goodMarkersAfter = jobsAfter.filter((j) => typeof j.spec === 'string' && j.spec.includes(GOOD_MARKER));
  const badMarkersAfter = jobsAfter.filter((j) => typeof j.spec === 'string' && j.spec.includes(BAD_MARKER));

  const idempotent =
    goodMarkersAfter.length === 1 &&
    badMarkersAfter.length === 1 &&
    goodFinal.id === goodMarkersAfter[0].id &&
    badFinal.id === badMarkersAfter[0].id;

  const summary = {
    ok: true,
    timestamp: new Date().toISOString(),
    apiBase: API_BASE,
    challengeWindowSec: CHALLENGE_WINDOW,
    health: {
      status: health.status ?? null,
      network: health.network ?? null,
      hasLiveDeployment: health.hasLiveDeployment ?? null,
    },
    policy: {
      agent: buyer,
      sellerAllowlisted: seller,
      perTxCap: policy.perTxCap ?? PER_TX_CAP,
      dailyCap: policy.dailyCap ?? DAILY_CAP,
      allowlistOnly: policy.allowlistOnly ?? true,
      paused: policy.paused ?? null,
      setTxHash: policyTxHash,
      allowlistTxHash: allowTxHash,
    },
    goodJob: {
      id: goodFinal.id,
      marker: GOOD_MARKER,
      state: goodFinal.state,
      action: goodCreated ? 'created' : 'existing',
      amount: goodFinal.amount,
      specHash: goodFinal.specHash,
      deliveryHash: goodFinal.deliveryHash,
      tx: goodFinal.tx,
    },
    badJob: {
      id: badFinal.id,
      marker: BAD_MARKER,
      state: badFinal.state,
      action: badCreated ? 'created' : 'existing',
      amount: badFinal.amount,
      specHash: badFinal.specHash,
      deliveryHash: badFinal.deliveryHash,
      disputeReasonHash: badFinal.disputeReasonHash,
      buyerRefundBps: badFinal.buyerRefundBps,
      buyerRefund: badFinal.buyerRefund,
      sellerPayout: badFinal.sellerPayout,
      tx: badFinal.tx,
    },
    idempotency: {
      secondOrLaterRun: !goodCreated && !badCreated,
      jobsTotalBefore: jobsBefore.length,
      jobsTotalAfter: jobsAfter.length,
      goodMarkerCountBefore: goodMarkersBefore.length,
      goodMarkerCountAfter: goodMarkersAfter.length,
      badMarkerCountBefore: badMarkersBefore.length,
      badMarkerCountAfter: badMarkersAfter.length,
      jobsTotalUnchanged: jobsBefore.length === jobsAfter.length,
      noDuplicates: idempotent,
    },
  };

  console.log('\n=== SEED SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err: unknown) => {
  if (err instanceof ApiError) {
    console.error(`\nERROR: ${err.method} ${err.path} -> HTTP ${err.status}`);
    console.error(err.bodyText);
    console.error(JSON.stringify({ ok: false, error: err.message, status: err.status }, null, 2));
  } else {
    console.error(`\nERROR: ${err instanceof Error ? err.message : String(err)}`);
    console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
  }
  process.exit(1);
});
