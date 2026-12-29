/**
 * TrustLayer buyer agent CLI
 * 
 * flow:
 *   1. POST /api/jobs       → create job (Created state)
 *   2. POST /api/jobs/:id/fund  → fund job (Funded state)
 *   3. Poll GET /api/jobs/:id → wait for Delivered/Released/Refunded
 *   4. GET /api/jobs/:id/receipts  → fetch receipt rows
 *   5. POST /api/jobs/:id/approve → Released (if delivered)
 * 
 * Dependencies: P3-T3 (job lifecycle API) + P3-T5 (x402 not needed for buyer core)
 * 
 * Usage: npm run agent:buyer  (from repo root)
 *  Exit 0 on success, exit 1 on any failure.
 */

import { fetch } from 'undici';
import { loadConfig } from '../backend/src/config.js';
import { verifyReceipt } from '../backend/src/receipts.js';
import { type VerificationResult } from '../backend/src/receipts.js';

const config = loadConfig();
const BASE = `http://${config.host ?? '127.0.0.1'}:${config.port ?? 8787}`;
const buyerPk = config.signers.buyer.publicKey();
const sellerPk = config.signers.seller.publicKey();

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
  console.log(`TrustLayer buyer agent — API at ${BASE}`);
  console.log(`Buyer key: ${buyerPk}`);
  console.log(`Seller key: ${sellerPk}\n`);

  // --- 1. Create job ---
  console.log('Step 1: Creating job...');
  const create = await api<{ jobId: number; job: Job }>('/api/jobs', {
    method: 'POST',
    body: JSON.stringify({
      buyer: buyerPk,
      seller: sellerPk,
      token: config.token.contractId,
      amount: '10000',                    // 0.001 TUSD (7 decimals)
      deadline: Math.floor(Date.now() / 1000) + 3600,  // 1h from now
      challengeWindow: 300,               // 5 min
      spec: 'TrustLayer buyer agent demo',
    }),
  });
  const job = create.job;
  console.log(`  Created job #${job.id}, state: ${job.state}`);
  console.log(`  tx: create=${job.tx.create}, label: ${job.label}`);

  // --- 2. Fund job ---
  console.log('\nStep 2: Funding job...');
  const fund = await api<{ success: boolean; job: Job; hash: string | null }>(`/api/jobs/${job.id}/fund`, {
    method: 'POST',
  });
  console.log(`  Fund result: success=${fund.success}, state: ${fund.job.state}`);
  if (fund.hash) console.log(`  fund tx hash: ${fund.hash}`);
  if (fund.job.state !== 'Funded') {
    console.error(`  ERROR: job not in Funded state, it is: ${fund.job.state}`);
    process.exit(1);
  }

  // --- 3. Poll for delivery ---
  console.log('\nStep 3: Polling for delivery (up to 60s)...');
  let attempts = 0;
  let delivered = false;
  while (attempts < 12) {
    const detail = await api<JobDetail>(`/api/jobs/${job.id}`);
    console.log(`  attempt ${attempts + 1}: state = ${detail.job.state}`);
    if (detail.job.state === 'Delivered') {
      console.log('  ✅ Job delivered!');
      delivered = true;
      break;
    }
    if (detail.job.state === 'Released' || detail.job.state === 'Refunded') {
      console.log(`  ⚠️  Job in terminal state: ${detail.job.state}`);
      delivered = false;
      break;
    }
    if (detail.job.state !== 'Created' && detail.job.state !== 'Funded') {
      console.log(`  ⏳ Unknown state, continuing...`);
    }
    attempts++;
    await new Promise(r => setTimeout(r, 5000));
  }

  if (!delivered) {
    console.error('  ❌ Timeout: did not reach Delivered state within 60s');
    process.exit(1);
  }

  // --- 4. Fetch receipts ---
  console.log('\nStep 4: Fetching receipts...');
  const receipts = await api<{ receipts: Array<{ id: string; kind: string; job_id?: number; payer: string; payee: string; amount: string; token: string; payload_hash: string; receipt_hash: string; signature: string; signer: string; canonical: string; receipt_json: string; tx_hash: string; verified: number; created_at: number } }>>(`/api/jobs/${job.id}/receipts`);
  const deliverRow = receipts.receipts.find((r: any) => r.kind === 'escrow' && r.receipt_json && r.receipt_json.includes('deliver'));
  if (!deliverRow) {
    console.error('  ❌ No deliver receipt found');
    process.exit(1);
  }
  console.log(`  Found deliver receipt id=${deliverRow.id}, verified=${deliverRow.verified}`);

  // --- 5. Verify receipt structure ---
  console.log('\nStep 5: Verifying receipt...');
  const verify: VerificationResult = await verifyReceipt(deliverRow.receipt_json!, {
    job: {
      buyer: detail.job.buyer,
      seller: detail.job.seller,
      amount: BigInt(detail.job.amount),
      token: detail.job.token,
      specHash: detail.job.specHash || '',
      deliveryHash: detail.job.deliveryHash || '',
      receiptHash: detail.job.receiptHash || '',
      deliveredAt: detail.job.deliveredAt || 0,
    },
  });
  if (!verify.valid) {
    console.error(`  ❌ Receipt verification failed: ${JSON.stringify(verify.errors)}`);
    process.exit(1);
  }
  console.log(`  ✅ Receipt verification PASSED`);
  verify.errors?.forEach((e: string) => console.log(`     - ${e}`));

  // --- 6. Approve job ---
  console.log('\nStep 6: Approving job...');
  const approve = await api<{ success: boolean; job: Job }>(`/api/jobs/${job.id}/approve`, {
    method: 'POST',
  });
  console.log(`  Approve result: success=${approve.success}, job.state=${approve.job.state}`);
  if (approve.job.state !== 'Released') {
    console.error(`  ❌ Job not in Released state, it is: ${approve.job.state}`);
    process.exit(1);
  }
  console.log(`  ✅ Job #${job.id} is now RELEASED`);

  console.log('\n🎉 Buyer agent complete — all steps succeeded ✅');
  process.exit(0);
}

main().catch((e) => {
  console.error('❌ buyer agent failed:', (e as Error).message);
  process.exit(1);
});
