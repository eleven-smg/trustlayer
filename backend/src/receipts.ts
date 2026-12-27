/**
 * Delivery proof primitives: canonical delivery receipts, hashing and ed25519
 * signature verification against the seller's Stellar account.
 *
 * A receipt is a compact JSON document binding a job, its parties, the agreed
 * spec hash, the delivered payload hash and the delivery time. The seller signs
 * the canonical UTF-8 bytes with its Stellar ed25519 key; the signature travels
 * beside the body. `receipt_hash = sha256(canonical body)` is stored on-chain by
 * `escrow.deliver`, binding the off-chain proof to the on-chain settlement.
 */
import { createHash, randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { bytesToHex, isHex32, nowSec } from './domain.js';

export interface ReceiptBody {
  /** schema version */
  v: 1;
  /** network identifier, e.g. "testnet" */
  network: string;
  job_id: number;
  buyer: string;
  seller: string;
  /** escrow amount in base units, decimal string */
  amount: string;
  /** token contract id (SAC) */
  token: string;
  /** sha256 of the agreed spec, 64 hex chars */
  spec_hash: string;
  /** sha256 of the delivered payload, 64 hex chars */
  delivery_hash: string;
  /** unix seconds when the seller signed the receipt */
  delivered_at: number;
  /** random 16-byte nonce, 32 hex chars (makes receipts unique) */
  nonce: string;
}

export interface SignedReceipt extends ReceiptBody {
  /** base64 ed25519 signature over the canonical body */
  signature: string;
  /** Stellar public key of the signer (must equal `seller`) */
  signer: string;
}

export const RECEIPT_FIELDS: readonly (keyof ReceiptBody)[] = [
  'v',
  'network',
  'job_id',
  'buyer',
  'seller',
  'amount',
  'token',
  'spec_hash',
  'delivery_hash',
  'delivered_at',
  'nonce',
];

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256Bytes(data: string | Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(data).digest());
}

/**
 * Canonical JSON: fixed field order, no whitespace, integers as JSON numbers.
 * Stable across key ordering in the input object.
 */
export function canonicalReceipt(body: ReceiptBody): string {
  const ordered: Record<string, unknown> = {};
  for (const field of RECEIPT_FIELDS) ordered[field] = body[field];
  return JSON.stringify(ordered);
}

/** Receipt hash stored on-chain (= sha256 of canonical body). */
export function receiptHash(body: ReceiptBody): string {
  return sha256Hex(canonicalReceipt(body));
}

export function newNonce(): string {
  return randomBytes(16).toString('hex');
}

/** Build the receipt body for a job. `deliveredAt` defaults to now. */
export function buildReceiptBody(input: {
  network: string;
  jobId: number;
  buyer: string;
  seller: string;
  amount: bigint | string;
  token: string;
  specHash: string;
  deliveryHash: string;
  deliveredAt?: number;
  nonce?: string;
}): ReceiptBody {
  return {
    v: 1,
    network: input.network,
    job_id: input.jobId,
    buyer: input.buyer,
    seller: input.seller,
    amount: input.amount.toString(),
    token: input.token,
    spec_hash: input.specHash.toLowerCase(),
    delivery_hash: input.deliveryHash.toLowerCase(),
    delivered_at: input.deliveredAt ?? nowSec(),
    nonce: input.nonce ?? newNonce(),
  };
}

/** Sign a receipt body with the seller's Stellar keypair. */
export function signReceipt(body: ReceiptBody, sellerKeypair: Keypair): SignedReceipt {
  const canonical = canonicalReceipt(body);
  const signature = Buffer.from(sellerKeypair.sign(Buffer.from(canonical, 'utf8'))).toString('base64');
  return { ...body, signature, signer: sellerKeypair.publicKey() };
}

export interface VerificationChecks {
  /** all required fields present and well-typed */
  structureValid: boolean;
  /** signer field equals the seller field */
  signerIsSeller: boolean;
  /** ed25519 signature over canonical body verifies against body.seller */
  signatureValid: boolean;
  /** sha256(canonical body) — what `deliver` should have stored on-chain */
  computedReceiptHash: string;
  /** payload supplied and sha256(payload) === body.delivery_hash (null if no payload supplied) */
  payloadHashMatch: boolean | null;
  /** on-chain delivery_hash === body.delivery_hash (null if no job context) */
  onChainDeliveryHashMatch: boolean | null;
  /** on-chain receipt_hash === computed receipt hash (null if no job context) */
  onChainReceiptHashMatch: boolean | null;
  /** receipt parties / amount / spec match the on-chain job (null if no job context) */
  jobBindingMatch: boolean | null;
  /** receipt delivered_at is within tolerance of on-chain delivered_at (null if no job context) */
  deliveredAtPlausible: boolean | null;
}

export interface VerificationResult {
  valid: boolean;
  checks: VerificationChecks;
  errors: string[];
  canonical: string | null;
  receipt: SignedReceipt | null;
}

export interface JobContext {
  buyer: string;
  seller: string;
  amount: bigint | string;
  token: string;
  specHash: string | null;
  deliveryHash: string | null;
  receiptHash: string | null;
  deliveredAt: number | null;
}

export interface VerifyOptions {
  /** raw delivered payload (string or bytes) */
  payload?: string | Uint8Array;
  /** on-chain job snapshot to bind the receipt against */
  job?: JobContext;
  /** allowed skew between receipt.delivered_at and on-chain delivered_at (seconds) */
  deliveredAtToleranceSec?: number;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

/** Structural validation of an untrusted receipt object. */
export function validateReceiptShape(input: unknown): { ok: true; receipt: SignedReceipt } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const r = input as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return { ok: false, errors: ['Receipt must be a JSON object.'] };
  if (r.v !== 1) errors.push('Receipt version (v) must be 1.');
  if (!isNonEmptyString(r.network)) errors.push('network must be a non-empty string.');
  if (!Number.isInteger(r.job_id) || (r.job_id as number) < 1) errors.push('job_id must be a positive integer.');
  if (!isNonEmptyString(r.buyer)) errors.push('buyer must be a Stellar public key.');
  if (!isNonEmptyString(r.seller)) errors.push('seller must be a Stellar public key.');
  if (!isNonEmptyString(r.amount) || !/^\d+$/.test(r.amount)) errors.push('amount must be a decimal integer string.');
  if (!isNonEmptyString(r.token)) errors.push('token must be a contract id.');
  if (!isHex32(r.spec_hash)) errors.push('spec_hash must be 64 hex chars.');
  if (!isHex32(r.delivery_hash)) errors.push('delivery_hash must be 64 hex chars.');
  if (!Number.isInteger(r.delivered_at) || (r.delivered_at as number) <= 0) errors.push('delivered_at must be a unix timestamp.');
  if (!isNonEmptyString(r.nonce) || !/^[0-9a-f]{32}$/i.test(r.nonce)) errors.push('nonce must be 32 hex chars.');
  if (!isNonEmptyString(r.signature)) errors.push('signature (base64) is required.');
  if (!isNonEmptyString(r.signer)) errors.push('signer (Stellar public key) is required.');
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, receipt: r as unknown as SignedReceipt };
}

/**
 * Verify a signed receipt.
 *
 * Always checks: structure, signer==seller, ed25519 signature over the canonical body.
 * Conditionally checks: payload hash, and on-chain binding when `job` context is supplied.
 */
export function verifyReceipt(input: unknown, opts: VerifyOptions = {}): VerificationResult {
  const errors: string[] = [];
  const shape = validateReceiptShape(input);
  const baseChecks: VerificationChecks = {
    structureValid: shape.ok,
    signerIsSeller: false,
    signatureValid: false,
    computedReceiptHash: '',
    payloadHashMatch: null,
    onChainDeliveryHashMatch: null,
    onChainReceiptHashMatch: null,
    jobBindingMatch: null,
    deliveredAtPlausible: null,
  };
  if (!shape.ok) {
    return { valid: false, checks: baseChecks, errors: shape.errors, canonical: null, receipt: null };
  }
  const receipt = shape.receipt;
  const body: ReceiptBody = {
    v: 1,
    network: receipt.network,
    job_id: receipt.job_id,
    buyer: receipt.buyer,
    seller: receipt.seller,
    amount: receipt.amount,
    token: receipt.token,
    spec_hash: receipt.spec_hash,
    delivery_hash: receipt.delivery_hash,
    delivered_at: receipt.delivered_at,
    nonce: receipt.nonce,
  };
  const canonical = canonicalReceipt(body);
  baseChecks.computedReceiptHash = sha256Hex(canonical);

  baseChecks.signerIsSeller = receipt.signer === receipt.seller;
  if (!baseChecks.signerIsSeller) errors.push('Receipt signer does not match the seller field.');

  try {
    const kp = Keypair.fromPublicKey(receipt.seller);
    baseChecks.signatureValid = kp.verify(
      Buffer.from(canonical, 'utf8'),
      Buffer.from(receipt.signature, 'base64'),
    );
  } catch {
    baseChecks.signatureValid = false;
  }
  if (!baseChecks.signatureValid) errors.push('Ed25519 signature does not verify for the seller key.');

  if (opts.payload !== undefined) {
    const payloadBytes = typeof opts.payload === 'string' ? Buffer.from(opts.payload, 'utf8') : opts.payload;
    baseChecks.payloadHashMatch = sha256Hex(payloadBytes) === receipt.delivery_hash.toLowerCase();
    if (!baseChecks.payloadHashMatch) {
      errors.push('Delivered payload hash does not match receipt.delivery_hash.');
    }
  }

  if (opts.job) {
    const job = opts.job;
    const tolerance = opts.deliveredAtToleranceSec ?? 300;
    baseChecks.onChainDeliveryHashMatch =
      job.deliveryHash != null && job.deliveryHash.toLowerCase() === receipt.delivery_hash.toLowerCase();
    baseChecks.onChainReceiptHashMatch =
      job.receiptHash != null && job.receiptHash.toLowerCase() === baseChecks.computedReceiptHash;
    baseChecks.jobBindingMatch =
      job.buyer === receipt.buyer &&
      job.seller === receipt.seller &&
      job.amount.toString() === receipt.amount &&
      job.token === receipt.token &&
      (job.specHash == null || job.specHash.toLowerCase() === receipt.spec_hash.toLowerCase());
    baseChecks.deliveredAtPlausible =
      job.deliveredAt != null && Math.abs(job.deliveredAt - receipt.delivered_at) <= tolerance;

    if (!baseChecks.onChainDeliveryHashMatch) errors.push('receipt.delivery_hash does not match the on-chain delivery_hash.');
    if (!baseChecks.onChainReceiptHashMatch) errors.push('Canonical receipt hash does not match the on-chain receipt_hash.');
    if (!baseChecks.jobBindingMatch) errors.push('Receipt parties/amount/spec do not match the on-chain job.');
    if (!baseChecks.deliveredAtPlausible) errors.push('receipt.delivered_at is not plausible for the on-chain delivery time.');
  }

  const valid =
    baseChecks.structureValid &&
    baseChecks.signerIsSeller &&
    baseChecks.signatureValid &&
    (baseChecks.payloadHashMatch === null || baseChecks.payloadHashMatch) &&
    (baseChecks.onChainDeliveryHashMatch === null || baseChecks.onChainDeliveryHashMatch) &&
    (baseChecks.onChainReceiptHashMatch === null || baseChecks.onChainReceiptHashMatch) &&
    (baseChecks.jobBindingMatch === null || baseChecks.jobBindingMatch) &&
    (baseChecks.deliveredAtPlausible === null || baseChecks.deliveredAtPlausible);

  return { valid, checks: baseChecks, errors, canonical, receipt };
}

/** Parse and verify a receipt JSON string. */
export function verifyReceiptJson(json: string, opts: VerifyOptions = {}): VerificationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return {
      valid: false,
      checks: {
        structureValid: false,
        signerIsSeller: false,
        signatureValid: false,
        computedReceiptHash: '',
        payloadHashMatch: null,
        onChainDeliveryHashMatch: null,
        onChainReceiptHashMatch: null,
        jobBindingMatch: null,
        deliveredAtPlausible: null,
      },
      errors: ['Receipt is not valid JSON.'],
      canonical: null,
      receipt: null,
    };
  }
  return verifyReceipt(parsed, opts);
}

// ------------------------------------------------------------------ x402 receipts

export interface X402ReceiptBody {
  v: 1;
  network: string;
  kind: 'x402';
  resource: string;
  payer: string;
  payee: string;
  amount: string;
  token: string;
  nonce: string;
  tx_hash: string;
  delivered_at: number;
  payload_hash: string;
}

export const X402_RECEIPT_FIELDS: readonly (keyof X402ReceiptBody)[] = [
  'v',
  'network',
  'kind',
  'resource',
  'payer',
  'payee',
  'amount',
  'token',
  'nonce',
  'tx_hash',
  'delivered_at',
  'payload_hash',
];

export function canonicalX402Receipt(body: X402ReceiptBody): string {
  const ordered: Record<string, unknown> = {};
  for (const field of X402_RECEIPT_FIELDS) ordered[field] = body[field];
  return JSON.stringify(ordered);
}

export interface SignedX402Receipt extends X402ReceiptBody {
  signature: string;
  signer: string;
}

export function signX402Receipt(body: X402ReceiptBody, sellerKeypair: Keypair): SignedX402Receipt {
  const canonical = canonicalX402Receipt(body);
  const signature = Buffer.from(sellerKeypair.sign(Buffer.from(canonical, 'utf8'))).toString('base64');
  return { ...body, signature, signer: sellerKeypair.publicKey() };
}

export function x402ReceiptHash(body: X402ReceiptBody): string {
  return sha256Hex(canonicalX402Receipt(body));
}

// ------------------------------------------------------------------ escrow lifecycle receipts

export type EscrowReceiptAction =
  | 'create'
  | 'fund'
  | 'deliver'
  | 'approve'
  | 'autoRelease'
  | 'dispute'
  | 'resolve'
  | 'cancel'
  | 'expire';

export interface EscrowReceiptInput {
  jobId: number;
  action: EscrowReceiptAction;
  txHash: string;
  buyer: string;
  seller: string;
  amount: bigint | string;
  token: string;
  /** sha256 of the delivered payload (deliver only) */
  payloadHash?: string | null;
  /** on-chain receipt_hash (deliver only) */
  onChainReceiptHash?: string | null;
  /** signed delivery receipt from the seller (deliver only) */
  signedReceipt?: SignedReceipt | null;
  createdAt?: number;
}

export interface EscrowReceiptRow {
  id: string;
  kind: 'escrow';
  jobId: number;
  resource: null;
  payer: string;
  payee: string;
  amount: string;
  token: string;
  payloadHash: string | null;
  receiptHash: string;
  signature: string | null;
  signer: string | null;
  canonical: string | null;
  receiptJson: string | null;
  txHash: string;
  verified: boolean;
  createdAt: number;
}

export function escrowReceiptId(jobId: number, action: EscrowReceiptAction): string {
  return `escrow:${jobId}:${action}`;
}

/**
 * Build the receipts-ledger row for an escrow lifecycle transaction.
 * When a signed seller delivery receipt is supplied its canonical JSON,
 * signature and receipt hash are recorded verbatim; otherwise the row is a
 * deterministic canonical record of the confirmed action keyed by tx hash.
 */
export function buildEscrowReceiptRow(input: EscrowReceiptInput): EscrowReceiptRow {
  const createdAt = input.createdAt ?? nowSec();
  const amount = input.amount.toString();

  if (input.signedReceipt) {
    const signed = input.signedReceipt;
    const canonical = canonicalReceipt(signed);
    const computedHash = sha256Hex(canonical);
    return {
      id: escrowReceiptId(input.jobId, input.action),
      kind: 'escrow',
      jobId: input.jobId,
      resource: null,
      payer: input.buyer,
      payee: input.seller,
      amount,
      token: input.token,
      payloadHash: signed.delivery_hash,
      receiptHash: input.onChainReceiptHash?.toLowerCase() ?? computedHash,
      signature: signed.signature,
      signer: signed.signer,
      canonical,
      receiptJson: JSON.stringify(signed),
      txHash: input.txHash,
      verified: true,
      createdAt,
    };
  }

  const canonical = JSON.stringify({
    v: 1,
    kind: 'escrow',
    action: input.action,
    job_id: input.jobId,
    tx_hash: input.txHash,
    payer: input.buyer,
    payee: input.seller,
    amount,
    token: input.token,
    payload_hash: input.payloadHash ?? null,
    receipt_hash: input.onChainReceiptHash ?? null,
    created_at: createdAt,
  });
  return {
    id: escrowReceiptId(input.jobId, input.action),
    kind: 'escrow',
    jobId: input.jobId,
    resource: null,
    payer: input.buyer,
    payee: input.seller,
    amount,
    token: input.token,
    payloadHash: input.payloadHash ?? null,
    receiptHash: sha256Hex(canonical),
    signature: null,
    signer: null,
    canonical,
    receiptJson: null,
    txHash: input.txHash,
    verified: true,
    createdAt,
  };
}

export { bytesToHex };
