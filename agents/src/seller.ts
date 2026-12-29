/**
 * TrustLayer seller agent CLI.
 *
 * Polls the real HTTP API for Funded jobs, produces a deterministic delivery
 * payload, delivers it (server stores the seller-signed receipt hash on-chain),
 * verifies the signature locally, and reports the receipt proof.
 *
 * Usage: npm run agent:seller   (API_BASE overrides the configured host/port)
 * Exit 0 on success (or when no funded job appears within the wait window).
 */

import { loadConfig } from '../../backend/src/config.js';
import { verifyReceipt, type SignedReceipt, type VerificationResult } from '../../backend/src/receipts.js';
import { apiJson, deliveryPayloadFor, resolveApiBase } from './common.js';

const config = loadConfig();
const BASE = resolveApiBase(config);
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
  tx: JobTxHashes;
}

interface DeliverResponse {
  success: boolean;
  jobId: number;
  hash: string;
  txHash: string;
  ledger: number;
  state: string;
  deliveryHash: string;
  receiptHash: string;
  receipt: SignedReceipt | null;
}

async function main(): Promise<void> {
  console.log(`TrustLayer seller agent — API at ${BASE}`);
  console.log(`Seller key: ${sellerPk}\n`);

  console.log('Step 1: Polling for funded jobs (up to 60s)...');
  let fundedJob: Job | null = null;
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    const jobsRes = await apiJson<{ success: boolean; jobs: Job[] }>(BASE, '/api/jobs');
    const funded = jobsRes.jobs.find((j) => j.state === 'Funded' && j.seller === sellerPk);
    if (funded) {
      fundedJob = funded;
      console.log(`  Found funded job #${funded.id}`);
      break;
    }
    console.log(`  attempt ${attempt}: no funded jobs for this seller yet`);
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }

  if (!fundedJob) {
    console.log('  No funded jobs found after 60s — exiting 0');
    return;
  }

  const job = fundedJob;
  console.log(`  Job #${job.id}, buyer=${job.buyer}, amount=${job.amount}, state=${job.state}`);

  console.log('\nStep 2: Delivering job...');
  const payload = deliveryPayloadFor(job.id);
  console.log(`  Payload: "${payload}"`);
  const delivery = await apiJson<DeliverResponse>(BASE, `/api/jobs/${job.id}/deliver`, {
    method: 'POST',
    body: JSON.stringify({ payload }),
  });
  console.log(`  Deliver result: success=${delivery.success}, state=${delivery.state}, tx=${delivery.txHash}`);
  if (delivery.state !== 'Delivered') throw new Error(`Job not Delivered after deliver(): ${delivery.state}`);
  if (!delivery.receipt) throw new Error('Delivery response did not include a signed receipt.');

  console.log('\nStep 3: Verifying receipt signature + on-chain binding...');
  const receipt = delivery.receipt;
  const verify: VerificationResult = verifyReceipt(receipt, {
    payload,
    job: {
      buyer: job.buyer,
      seller: job.seller,
      amount: job.amount,
      token: job.token,
      specHash: job.specHash,
      deliveryHash: delivery.deliveryHash,
      receiptHash: delivery.receiptHash,
      deliveredAt: Math.floor(Date.now() / 1000),
    },
    deliveredAtToleranceSec: 300,
  });
  if (!verify.valid) throw new Error(`Receipt verification FAILED: ${verify.errors.join('; ')}`);
  console.log('  Receipt verification PASSED — seller signature valid');

  console.log(`\nSeller agent complete — job #${job.id} Delivered`);
  console.log(
    JSON.stringify(
      {
        ok: true,
        jobId: job.id,
        state: delivery.state,
        tx: { deliver: delivery.txHash },
        deliveryHash: delivery.deliveryHash,
        receiptHash: delivery.receiptHash,
        signer: receipt.signer,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error('seller agent failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
