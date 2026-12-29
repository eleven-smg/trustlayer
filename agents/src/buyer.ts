/**
 * TrustLayer buyer agent CLI.
 *
 * Drives the real HTTP API end to end:
 *   create job -> fund (policy preflight) -> wait for seller delivery ->
 *   fetch + verify the seller-signed delivery receipt -> approve (Released).
 *
 * Usage: npm run agent:buyer   (API_BASE overrides the configured host/port)
 * Exit 0 on success, 1 on any failure.
 */

import { loadConfig } from '../../backend/src/config.js';
import { verifyReceiptJson, type VerificationResult } from '../../backend/src/receipts.js';
import { apiJson, escrowDeliverReceiptId, isTerminalJobState, resolveApiBase } from './common.js';

const config = loadConfig();
const BASE = resolveApiBase(config);
const buyerPk = config.signers.buyer.publicKey();
const sellerPk = config.signers.seller.publicKey();

interface JobTxHashes {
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

interface Job {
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
  tx: JobTxHashes;
  label: string | null;
  seeded: boolean;
  updatedAt: number;
}

interface ActionResponse {
  success: boolean;
  jobId: number;
  hash: string;
  txHash: string;
  ledger: number;
  state: string;
}

interface CreateJobResponse {
  success: boolean;
  jobId: number;
  id: number;
  hash: string;
  txHash: string;
  ledger: number;
  job: Job;
}

interface ReceiptRow {
  id: string;
  kind: string;
  jobId: number | null;
  payloadHash: string | null;
  receiptHash: string;
  signature: string | null;
  signer: string | null;
  receiptJson: string | null;
  txHash: string | null;
  verified: boolean;
  createdAt: number;
}

async function getJob(jobId: number): Promise<Job> {
  const detail = await apiJson<{ success: boolean; job: Job }>(BASE, `/api/jobs/${jobId}`);
  return detail.job;
}

async function main(): Promise<void> {
  console.log(`TrustLayer buyer agent — API at ${BASE}`);
  console.log(`Buyer key: ${buyerPk}`);
  console.log(`Seller key: ${sellerPk}\n`);

  const health = await apiJson<{ hasLiveDeployment: boolean; network: string }>(BASE, '/api/health');
  if (!health.hasLiveDeployment) throw new Error('Backend has no live testnet deployment configured.');
  console.log(`Health: network=${health.network}, liveDeployment=true\n`);

  // 1. Create job
  console.log('Step 1: Creating job...');
  const create = await apiJson<CreateJobResponse>(BASE, '/api/jobs', {
    method: 'POST',
    body: JSON.stringify({
      buyer: buyerPk,
      seller: sellerPk,
      token: config.token.contractId,
      amount: '10000',
      deadline: Math.floor(Date.now() / 1000) + 3600,
      challengeWindow: 300,
      spec: 'TrustLayer buyer agent demo',
    }),
  });
  const job = create.job;
  console.log(`  Created job #${job.id}, state: ${job.state}, tx: ${create.txHash}`);

  // 2. Fund job (policy preflight enforced server-side)
  console.log('\nStep 2: Funding job...');
  const fund = await apiJson<ActionResponse>(BASE, `/api/jobs/${job.id}/fund`, { method: 'POST' });
  console.log(`  Fund result: success=${fund.success}, state=${fund.state}, tx: ${fund.txHash}`);
  if (fund.state !== 'Funded') throw new Error(`Job not Funded after fund(): ${fund.state}`);

  // 3. Poll for delivery
  console.log('\nStep 3: Polling for delivery (up to 60s)...');
  let latestJob: Job | null = null;
  let delivered = false;
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    latestJob = await getJob(job.id);
    console.log(`  attempt ${attempt}: state = ${latestJob.state}`);
    if (latestJob.state === 'Delivered') {
      delivered = true;
      break;
    }
    if (isTerminalJobState(latestJob.state)) {
      throw new Error(`Job reached terminal state before delivery: ${latestJob.state}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  if (!delivered || !latestJob) throw new Error('Timed out waiting for Delivered state.');

  // 4. Fetch and verify the signed delivery receipt
  console.log('\nStep 4: Fetching receipts...');
  const receipts = await apiJson<{ success: boolean; receipts: ReceiptRow[] }>(BASE, `/api/jobs/${job.id}/receipts`);
  const deliverRow =
    receipts.receipts.find((r) => r.id === escrowDeliverReceiptId(job.id)) ??
    receipts.receipts.find((r) => r.receiptJson !== null);
  if (!deliverRow || !deliverRow.receiptJson) throw new Error('No signed deliver receipt found.');
  console.log(`  Found deliver receipt id=${deliverRow.id}, verified=${deliverRow.verified}, tx=${deliverRow.txHash}`);

  console.log('\nStep 5: Verifying receipt signature + on-chain binding...');
  const verify: VerificationResult = verifyReceiptJson(deliverRow.receiptJson, {
    job: {
      buyer: latestJob.buyer,
      seller: latestJob.seller,
      amount: latestJob.amount,
      token: latestJob.token,
      specHash: latestJob.specHash,
      deliveryHash: latestJob.deliveryHash,
      receiptHash: latestJob.receiptHash,
      deliveredAt: latestJob.deliveredAt,
    },
  });
  if (!verify.valid) throw new Error(`Receipt verification failed: ${verify.errors.join('; ')}`);
  console.log('  Receipt verification PASSED');
  console.log(`  canonical hash: ${verify.checks.computedReceiptHash}`);

  // 6. Approve and release escrow
  console.log('\nStep 6: Approving job...');
  const approve = await apiJson<ActionResponse>(BASE, `/api/jobs/${job.id}/approve`, { method: 'POST' });
  console.log(`  Approve result: success=${approve.success}, state=${approve.state}, tx: ${approve.txHash}`);
  if (approve.state !== 'Released') throw new Error(`Job not Released after approve(): ${approve.state}`);

  console.log(`\nBuyer agent complete — job #${job.id} Released`);
  console.log(
    JSON.stringify(
      {
        ok: true,
        jobId: job.id,
        state: approve.state,
        tx: {
          create: create.txHash,
          fund: fund.txHash,
          deliver: deliverRow.txHash,
          approve: approve.txHash,
        },
        receiptHash: verify.checks.computedReceiptHash,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error('buyer agent failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
