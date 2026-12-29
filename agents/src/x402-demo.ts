/**
 * TrustLayer x402 paid-call demo CLI (real Stellar testnet SEP-41 payment).
 *
 * Flow:
 *   1. GET /api/x402/data?symbol=BTC -> 402 + PAYMENT-REQUIRED (base64 JSON challenge)
 *   2. Buyer sends a real SEP-41 `transfer` on Stellar testnet via SorobanChain
 *   3. Poll chain.getTransaction(txHash) until the transfer is confirmed and matches
 *   4. GET /api/x402/data?symbol=BTC with X-PAYMENT -> 200 + data + X-PAYMENT-RESPONSE
 *   5. Verify the seller-signed x402 receipt, payload hash and receipt hash
 *   6. Replay the same X-PAYMENT -> expect 409 X402_REPLAY
 *
 * Usage: npm run agent:x402  (from repo root or agents/; API_BASE overrides API host/port)
 * Exit 0 on success, exit 1 on any failure.
 */

import { Keypair } from '@stellar/stellar-sdk';
import { loadConfig } from '../../backend/src/config.js';
import { SorobanChain } from '../../backend/src/chain.js';
import {
  decodeBase64Json,
  encodeBase64Json,
  verifyTransferTx,
  type X402Challenge,
} from '../../backend/src/x402.js';
import {
  canonicalX402Receipt,
  sha256Hex,
  x402ReceiptHash,
  type SignedX402Receipt,
  type X402ReceiptBody,
} from '../../backend/src/receipts.js';
import { httpJson, resolveApiBase } from './common.js';

interface ChallengeResponse {
  success: false;
  code: string;
  error: string;
  challenge?: X402Challenge;
}

interface PaymentResponse {
  success: boolean;
  data?: unknown;
  receipt?: SignedX402Receipt;
  txHash?: string;
  ledger?: number;
  explorerUrl?: string;
  receiptHash?: string;
}

interface ErrorResponse {
  success?: boolean;
  code?: string;
  error?: string;
}

function fail(message: string): never {
  throw new Error(message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function requireObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${label} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const BASE = resolveApiBase(config);
  const buyerPk = config.signers.buyer.publicKey();
  const sellerPk = config.signers.seller.publicKey();
  const tokenContract = config.token.contractId;
  const expectedNetwork = `stellar:${config.network}`;

  console.log(`TrustLayer x402 demo — API at ${BASE}`);
  console.log(`Token: ${config.token.name} (${config.token.code}) ${tokenContract}`);
  console.log(`x402 price: ${config.x402.price} base units (${config.x402.description})\n`);

  // --- 1. Get 402 challenge from PAYMENT-REQUIRED header ---
  console.log('Step 1: Requesting 402 challenge...');
  const challengeRes = await httpJson<ChallengeResponse | ErrorResponse>(BASE, '/api/x402/data?symbol=BTC');
  if (challengeRes.status !== 402) {
    fail(`Expected HTTP 402 for unpaid request, got ${challengeRes.status}: ${JSON.stringify(challengeRes.body)}`);
  }
  const paymentRequiredHeader = challengeRes.headers.get('PAYMENT-REQUIRED');
  if (!paymentRequiredHeader) fail('402 response is missing the PAYMENT-REQUIRED header.');
  const decodedChallenge = decodeBase64Json(paymentRequiredHeader);
  if (!decodedChallenge.ok) {
    fail(`PAYMENT-REQUIRED header is not valid base64 JSON: ${decodedChallenge.error}`);
  }
  const rawChallenge = requireObject(decodedChallenge.value, 'PAYMENT-REQUIRED challenge');
  const challenge = rawChallenge as unknown as X402Challenge;

  if (challenge.x402Version !== 1) fail(`Expected x402Version=1, got ${String(challenge.x402Version)}.`);
  if (challenge.scheme !== 'exact') fail(`Expected scheme='exact', got '${String(challenge.scheme)}'.`);
  if (challenge.network !== expectedNetwork) {
    fail(`Expected network='${expectedNetwork}', got '${String(challenge.network)}'.`);
  }
  if (challenge.asset !== tokenContract) {
    fail(`Expected asset='${tokenContract}', got '${String(challenge.asset)}'.`);
  }
  if (BigInt(String(challenge.amount)) !== config.x402.price) {
    fail(`Expected amount=${config.x402.price.toString()}, got '${String(challenge.amount)}'.`);
  }
  if (challenge.payTo !== sellerPk) {
    fail(`Expected payTo='${sellerPk}', got '${String(challenge.payTo)}'.`);
  }
  if (!/^[0-9a-f]{32}$/i.test(String(challenge.nonce))) {
    fail(`Challenge nonce is not 32 hex characters: '${String(challenge.nonce)}'.`);
  }
  console.log(`  ✅ Received 402 + PAYMENT-REQUIRED (nonce=${challenge.nonce})`);
  console.log(`     amount=${challenge.amount}, payTo=${challenge.payTo}, asset=${challenge.asset}`);

  // --- 2. Send a real SEP-41 transfer on Stellar testnet ---
  console.log('\nStep 2: Sending real SEP-41 transfer via SorobanChain...');
  const chain = new SorobanChain(config);
  const transfer = await chain.transferToken('buyer', challenge.payTo, BigInt(challenge.amount));
  const txHash = transfer.hash.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(txHash)) fail(`Transfer returned invalid tx hash '${transfer.hash}'.`);
  console.log(`  Submitted txHash=${txHash}`);

  // --- 3. Poll getTransaction until confirmed and matching the required transfer ---
  console.log('\nStep 3: Verifying transfer on-chain (polling up to 15s)...');
  let verifiedLedger: number | null = null;
  let lastVerificationError = 'transaction not found';
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const tx = await chain.getTransaction(txHash);
    if (tx) {
      if (!tx.successful) {
        fail(`Payment transaction ${txHash} failed on-chain at ledger ${tx.ledger}.`);
      }
      const check = verifyTransferTx(tx, challenge, { from: buyerPk }, config);
      if (check.ok) {
        verifiedLedger = check.tx.ledger;
        break;
      }
      lastVerificationError = `${check.code}: ${check.reason}`;
    } else {
      lastVerificationError = 'transaction not found';
    }
    await sleep(1000);
  }
  if (verifiedLedger === null) {
    fail(`Timed out waiting for confirmed transfer ${txHash}: ${lastVerificationError}`);
  }
  console.log(`  ✅ Confirmed transfer at ledger ${verifiedLedger}`);

  // --- 4. Pay the x402 endpoint with X-PAYMENT ---
  console.log('\nStep 4: Requesting paid resource with X-PAYMENT...');
  const paymentB64 = encodeBase64Json({
    scheme: 'exact',
    network: challenge.network,
    txHash,
    from: buyerPk,
    nonce: challenge.nonce,
  });
  const payRes = await httpJson<PaymentResponse | ErrorResponse>(BASE, '/api/x402/data?symbol=BTC', {
    headers: { 'X-PAYMENT': paymentB64 },
  });
  if (payRes.status !== 200) {
    fail(`Expected HTTP 200 for paid request, got ${payRes.status}: ${JSON.stringify(payRes.body)}`);
  }
  const payBody = payRes.body as PaymentResponse;
  if (payBody.success !== true) fail('Paid response did not report success=true.');
  if (payBody.data === undefined || payBody.data === null) fail('Paid response is missing data.');
  if (payBody.txHash?.toLowerCase() !== txHash) {
    fail(`Paid response txHash '${String(payBody.txHash)}' does not match '${txHash}'.`);
  }
  if (payBody.ledger !== verifiedLedger) {
    fail(`Paid response ledger '${String(payBody.ledger)}' does not match verified ledger '${verifiedLedger}'.`);
  }
  const paymentResponseHeader = payRes.headers.get('X-PAYMENT-RESPONSE');
  if (!paymentResponseHeader) fail('200 response is missing the X-PAYMENT-RESPONSE header.');
  console.log('  ✅ Received 200 + data + X-PAYMENT-RESPONSE');

  // --- 5. Verify the signed x402 receipt, payload hash and receipt hash ---
  console.log('\nStep 5: Verifying signed x402 receipt...');
  const receipt = payBody.receipt;
  if (!receipt) fail('Paid response body is missing receipt.');
  const receiptBody: X402ReceiptBody = {
    v: receipt.v,
    network: receipt.network,
    kind: receipt.kind,
    resource: receipt.resource,
    payer: receipt.payer,
    payee: receipt.payee,
    amount: receipt.amount,
    token: receipt.token,
    nonce: receipt.nonce,
    tx_hash: receipt.tx_hash,
    delivered_at: receipt.delivered_at,
    payload_hash: receipt.payload_hash,
  };
  if (receiptBody.v !== 1) fail(`Receipt version must be 1, got ${String(receiptBody.v)}.`);
  if (receiptBody.network !== config.network) {
    fail(`Receipt network '${receiptBody.network}' does not match '${config.network}'.`);
  }
  if (receiptBody.kind !== 'x402') fail(`Receipt kind must be 'x402', got '${String(receiptBody.kind)}'.`);
  if (receiptBody.resource !== challenge.resource) {
    fail(`Receipt resource '${receiptBody.resource}' does not match '${challenge.resource}'.`);
  }
  if (receiptBody.payer !== buyerPk) {
    fail(`Receipt payer '${receiptBody.payer}' does not match buyer '${buyerPk}'.`);
  }
  if (receiptBody.payee !== challenge.payTo) {
    fail(`Receipt payee '${receiptBody.payee}' does not match payTo '${challenge.payTo}'.`);
  }
  if (receiptBody.amount !== challenge.amount) {
    fail(`Receipt amount '${receiptBody.amount}' does not match '${challenge.amount}'.`);
  }
  if (receiptBody.token !== tokenContract) {
    fail(`Receipt token '${receiptBody.token}' does not match '${tokenContract}'.`);
  }
  if (receiptBody.nonce.toLowerCase() !== challenge.nonce.toLowerCase()) {
    fail(`Receipt nonce '${receiptBody.nonce}' does not match '${challenge.nonce}'.`);
  }
  if (receiptBody.tx_hash.toLowerCase() !== txHash) {
    fail(`Receipt tx_hash '${receiptBody.tx_hash}' does not match '${txHash}'.`);
  }
  if (receipt.signer !== sellerPk) {
    fail(`Receipt signer '${String(receipt.signer)}' does not match seller '${sellerPk}'.`);
  }

  const payloadHash = sha256Hex(JSON.stringify(payBody.data));
  if (payloadHash !== receiptBody.payload_hash.toLowerCase()) {
    fail(`Payload hash ${payloadHash} does not match receipt.payload_hash ${receiptBody.payload_hash}.`);
  }

  const canonical = canonicalX402Receipt(receiptBody);
  let signatureValid = false;
  try {
    const sellerKey = Keypair.fromPublicKey(receipt.signer);
    signatureValid = sellerKey.verify(
      Buffer.from(canonical, 'utf8'),
      Buffer.from(receipt.signature, 'base64'),
    );
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) fail('Receipt ed25519 signature does not verify for the seller key.');

  const computedReceiptHash = x402ReceiptHash(receiptBody);
  if (!payBody.receiptHash || computedReceiptHash !== payBody.receiptHash.toLowerCase()) {
    fail(`Computed receipt hash ${computedReceiptHash} does not match response receiptHash ${String(payBody.receiptHash)}.`);
  }

  const decodedHeaderReceipt = decodeBase64Json(paymentResponseHeader);
  if (!decodedHeaderReceipt.ok) {
    fail(`X-PAYMENT-RESPONSE header is not valid base64 JSON: ${decodedHeaderReceipt.error}`);
  }
  const headerReceipt = requireObject(decodedHeaderReceipt.value, 'X-PAYMENT-RESPONSE receipt');
  if (
    headerReceipt.signature !== receipt.signature ||
    headerReceipt.signer !== receipt.signer ||
    String(headerReceipt.tx_hash).toLowerCase() !== txHash ||
    String(headerReceipt.nonce).toLowerCase() !== challenge.nonce.toLowerCase() ||
    headerReceipt.payload_hash !== receipt.payload_hash
  ) {
    fail('X-PAYMENT-RESPONSE header does not match the receipt in the response body.');
  }
  console.log(`  ✅ Receipt signature valid, payload hash matches, receiptHash=${computedReceiptHash}`);

  // --- 6. Replay the same X-PAYMENT and expect 409 X402_REPLAY ---
  console.log('\nStep 6: Replaying the same X-PAYMENT (expect 409 X402_REPLAY)...');
  const replayRes = await httpJson<ErrorResponse>(BASE, '/api/x402/data?symbol=BTC', {
    headers: { 'X-PAYMENT': paymentB64 },
  });
  if (replayRes.status !== 409) {
    fail(`Expected HTTP 409 for replayed X-PAYMENT, got ${replayRes.status}: ${JSON.stringify(replayRes.body)}`);
  }
  if (replayRes.body?.code !== 'X402_REPLAY') {
    fail(`Expected replay error code X402_REPLAY, got '${String(replayRes.body?.code)}'.`);
  }
  console.log('  ✅ Replay rejected with 409 X402_REPLAY');

  console.log('\n🎉 x402 real testnet payment complete — 402 -> pay -> 200 -> 409 replay ✅');
  console.log(
    JSON.stringify(
      {
        ok: true,
        base: BASE,
        txHash,
        ledger: verifiedLedger,
        statuses: {
          challenge: challengeRes.status,
          payment: payRes.status,
          replay: replayRes.status,
        },
        receiptHash: computedReceiptHash,
        payloadHash,
        signer: receipt.signer,
        explorerUrl: payBody.explorerUrl ?? `${config.explorerBase}/tx/${txHash}`,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error('❌ x402 demo failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
