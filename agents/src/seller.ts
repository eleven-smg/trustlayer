/**
 * TrustLayer seller agent CLI
 * 
 * flow:
 *   1. Poll GET /api/jobs → find jobs with state === 'Funded'
 *   2. For each funded job, POST /api/jobs/:id/deliver { payload }
 *   3. Verify the returned receipt is signed correctly by seller key
 *   4. Exit when no more funded jobs
 * 
 * Dependencies: P3-T3 (job lifecycle API)
 * 
 * Usage: npm run agent:seller  (from repo root)
 *  Exit 0 on success, exit 1 on any failure.
 */

import { fetch } from 'undici';
import { loadConfig } from '../backend/src/config.js';
import { canonicalReceipt, verifyReceipt, type VerificationResult } from '../backend/src/receipts.js';
import { buildReceiptBody } from '../backend/src/receipts.js';
import { Keypair } from '@stellar/stellar-sdk';

const config = loadConfig();
const BASE = `http://${config.host ?? '127.0.0.1'}:${config.port ?? 8787}`;
const sellerPk = config.signers.seller.publicKey();
const sellerKp = config.signers.seller;

interface Job {
  id: number;
  buyer: string;
  seller: string;
  token: string;
  amount: string;
  deadline: number;
  challengeWindow: number;
  arbiter: string;
  spec: string | null;
  state: string;
  createdAt: number;
  fundedAt: number | null;
  deliveredAt: number | null;
  deliveryHash: string | null;
  receiptHash: string | null;
  disputeReasonHash: string | null;
  resolvedAt: number | null;
  buyerRefundBps: number;
  buyerRefund: string | null;
  sellerPayout: string | null;
  tx: { create: string; fund: string | null; deliver: string | null; approve: string | null; resolve: string | null; cancel: string | null; expire: string | null };
  label: string | null;
  seeded: boolean;
  updatedAt: number;
}

interface JobDetail extends Job {
  // same as Job
  receipt?: { signedReceipt: { signature: string; signer: string }; receiptHash: string; payload: string; verified: boolean; createdAt: number } | null;
  actionResponse?: { success: boolean; job: Job } | null;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...init.headers },
    ...init,
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`API ${res.status} ${path}: ${txt}`);
  }
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  console.log(`TrustLayer seller agent — API at ${BASE}`);
  console.log(`Seller key: ${sellerPk}\n`);

  // --- 1. Poll for funded jobs ---
  console.log('Step 1: Polling for funded jobs (up to 60s)...');
  let attempts = 0;
  let fundedJob: JobDetail | null = null;

  while (attempts < 12) {
    const jobsRes = await api<{ jobs: JobDetail[] }>('/api/jobs');
    const funded = jobsRes.jobs.find((j: any) => j.state === 'Funded');
    if (funded) {
      fundedJob = funded;
      console.log(`  ✅ Found funded job #${funded.id}`);
      break;
    }
    console.log(`  attempt ${attempts + 1}: no funded jobs yet`);
    attempts++;
    await new Promise(r => setTimeout(r, 5000));
  }

  if (!fundedJob) {
    console.log('  ℹ️  No funded jobs found after 60s — exiting 0');
    process.exit(0);
  }

  const job = fundedJob;
  console.log(`  Job #${job.id}, buyer=${job.buyer}, seller=${job.seller}, amount=${job.amount}, state=${job.state}`);

  // --- 2. Deliver the job ---
  console.log('\nStep 2: Delivering job...');

  // Generate a payload describing the delivery
  const payload = `TrustLayer delivery job ${job.id}`;
  console.log(`  Payload: "${payload}"`);

  const deliveryRes = await api<{ success: boolean; job: Job; receipt?: { signedReceipt: { signature: string; signer: string }; receiptHash: string; payload: string; verified: boolean; createdAt: number } }>(`/api/jobs/${job.id}/deliver`, {
    method: 'POST',
    body: JSON.stringify({ payload }),
  });

  const delivered = deliveryRes.job;
  console.log(`  Deliver result: success=${deliveryRes.success}, job.state=${delivered.state}`);
  if (delivered.receipt) {
    console.log(`  Receipt provided: verified=${delivered.receipt.verified}, receiptHash=${delivered.receipt.receiptHash}`);
  }

  if (delivered.state !== 'Delivered') {
    console.error(`  ❌ Job not in Delivered state, it is: ${delivered.state}`);
    // Show the response body for debugging
    console.error(`  Full delivery response:`, deliveryRes);
    process.exit(1);
  }

  // --- 3. Verify the receipt is signed correctly ---
  console.log('\nStep 3: Verifying receipt signature...');

  if (!delivered.receipt || !delivered.receipt.signedReceipt) {
    console.error('  ❌ No signed receipt in delivery response');
    process.exit(1);
  }

  const receipt = delivered.receipt;
  const verify: VerificationResult = await verifyReceipt(receipt!, {
    payload,
    // We don't have a full job context here, but verifyReceipt can work with just payload
    // The important thing is the ed25519 signature verification over the canonical body
  });

  if (!verify.valid) {
    console.error(`  ❌ Receipt verification FAILED: ${JSON.stringify(verify.errors)}`);
    // Print some debug info
    const bodyFields = buildReceiptBody({
      network: config.network,
      jobId: job.id,
      buyer: job.buyer,
      seller: job.seller,
      amount: job.amount,
      token: job.token,
      specHash: job.specHash || '',
      deliveryHash: delivered.deliveryHash || '',
    });
    console.error(`  Canonical body would be: ${JSON.stringify(bodyFields)}`);
    process.exit(1);
  }

  console.log(`  ✅ Receipt verification PASSED — seller signature valid`);
  verify.errors?.forEach((e: string) => console.log(`     - ${e}`));

  console.log('\n🎉 Seller agent complete — delivery verified ✅');
  process.exit(0);
}

main().catch((e) => {
  console.error('❌ seller agent failed:', (e as Error).message);
  process.exit(1);
});
