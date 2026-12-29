/**
 * x402 "exact" scheme primitives for TrustLayer's self-facilitated paywall.
 *
 * Flow (see DECISIONS D-009):
 *  1. Unpaid request -> 402 with a `PAYMENT-REQUIRED` header (base64 JSON challenge).
 *  2. Buyer sends a real SEP-41 `transfer` on Stellar and retries with
 *     `X-PAYMENT: base64({ scheme, network, txHash, from, nonce })`.
 *  3. The backend verifies the on-chain transaction against the challenge and
 *     issues a seller-signed `X402ReceiptBody` receipt.
 *
 * Everything in this module is pure (no DB, no network) so it can be unit tested
 * independently of the Hono routes and the Soroban RPC client.
 */
import { randomBytes } from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';
import type { Config, SignerRole } from './config.js';
import { nowSec } from './domain.js';
import { AppError } from './errors.js';
import { sha256Hex, type X402ReceiptBody } from './receipts.js';

export const X402_VERSION = 1 as const;
export const X402_SCHEME = 'exact' as const;
export const X402_NETWORK_PREFIX = 'stellar:';
/** Number of 32-bit x402 challenges retained per request is n/a; nonce is 16 random bytes (32 hex). */
export const X402_NONCE_BYTES = 16;

/** Structural transaction summary compatible with `SorobanChain.getTransaction`. */
export interface X402TxSummary {
  hash: string;
  successful: boolean;
  ledger: number;
  createdAt: number | null;
  sourceAccount: string | null;
  invoke: {
    contractId: string;
    fnName: string;
    args: unknown[];
  } | null;
}

/** Minimal chain surface used by the x402 routes and verifier. */
export interface X402Chain {
  getTransaction(hash: string): Promise<X402TxSummary | null>;
  publicKey(role: SignerRole): string;
  /** Optional demo-mode helper used by the UI playground (buyer-signed SEP-41 transfer). */
  transferToken?(
    role: SignerRole,
    to: string,
    amount: bigint,
  ): Promise<{ hash: string; ledger: number | null; result: unknown }>;
}

export interface X402Challenge {
  x402Version: 1;
  scheme: 'exact';
  network: string;
  /** token SAC contract id */
  asset: string;
  assetCode: string;
  assetDecimals: number;
  /** price in base units, decimal string */
  amount: string;
  payTo: string;
  resource: string;
  description: string;
  /** 32 hex chars (16 random bytes) */
  nonce: string;
  /** unix seconds */
  expiresAt: number;
  maxTimeoutSeconds: number;
}

export interface X402Payment {
  scheme: 'exact';
  network: string;
  txHash: string;
  from: string;
  nonce: string;
}

export interface X402DemoData {
  resource: string;
  symbol: string;
  pair: string;
  signal: 'BUY' | 'HOLD' | 'SELL';
  confidence: number;
  price: string;
  amount: string;
  assetCode: string;
  assetDecimals: number;
  asOf: number;
  ledger: number;
  txHash: string;
  nonce: string;
  demo: true;
  disclaimer: string;
}

// ------------------------------------------------------------------ base64 JSON headers

/** Base64-encode a UTF-8 JSON value (used for PAYMENT-REQUIRED / X-PAYMENT-RESPONSE). */
export function encodeBase64Json(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
}

export type DecodeBase64JsonResult =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

/**
 * Decode a base64-encoded UTF-8 JSON header value. Malformed base64, invalid
 * UTF-8 JSON, or a non-string input return a structured error instead of throwing.
 */
export function decodeBase64Json(input: string | Buffer): DecodeBase64JsonResult {
  let raw: string;
  if (typeof input === 'string') {
    raw = input;
  } else if (Buffer.isBuffer(input)) {
    raw = input.toString('utf8');
  } else {
    return { ok: false, error: 'Header value must be a base64 string.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'Header value is empty.' };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) || trimmed.length % 4 === 1) {
    return { ok: false, error: 'Header value is not valid base64.' };
  }
  // Accept standard padded base64 as well as valid unpadded base64.
  const padded = trimmed.length % 4 === 0 ? trimmed : trimmed + '='.repeat(4 - (trimmed.length % 4));
  let text: string;
  try {
    text = Buffer.from(padded, 'base64').toString('utf8');
  } catch {
    return { ok: false, error: 'Header value is not valid base64.' };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Header value is not valid JSON.' };
  }
  return { ok: true, value };
}

// ------------------------------------------------------------------ challenge

export function x402Network(config: Pick<Config, 'network'>): string {
  return `${X402_NETWORK_PREFIX}${config.network}`;
}

export function newChallengeNonce(): string {
  return randomBytes(X402_NONCE_BYTES).toString('hex');
}

/** Build a fresh x402 challenge for the premium resource. */
export function buildX402Challenge(input: {
  config: Config;
  payTo: string;
  now?: number;
  nonce?: string;
  resource?: string;
}): X402Challenge {
  const { config, payTo } = input;
  const now = input.now ?? nowSec();
  const ttl = Math.max(1, Math.floor(config.x402.challengeTtlSec));
  return {
    x402Version: X402_VERSION,
    scheme: X402_SCHEME,
    network: x402Network(config),
    asset: config.token.contractId,
    assetCode: config.token.code,
    assetDecimals: config.token.decimals,
    amount: config.x402.price.toString(),
    payTo,
    resource: input.resource ?? config.x402.resource,
    description: config.x402.description,
    nonce: input.nonce ?? newChallengeNonce(),
    expiresAt: now + ttl,
    maxTimeoutSeconds: ttl,
  };
}

// ------------------------------------------------------------------ X-PAYMENT parsing

export interface XPaymentValidationOk {
  ok: true;
  payment: X402Payment;
}
export interface XPaymentValidationError {
  ok: false;
  error: string;
}
export type XPaymentValidationResult = XPaymentValidationOk | XPaymentValidationError;

/** Validate an already-decoded X-PAYMENT object against the local config. */
export function validateXPayment(input: unknown, config: Config): XPaymentValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'X-PAYMENT payload must be a JSON object.' };
  }
  const obj = input as Record<string, unknown>;

  if (obj.scheme !== X402_SCHEME) {
    return { ok: false, error: `X-PAYMENT scheme must be "${X402_SCHEME}".` };
  }
  const expectedNetwork = x402Network(config);
  if (obj.network !== expectedNetwork) {
    return { ok: false, error: `X-PAYMENT network must be "${expectedNetwork}".` };
  }
  if (typeof obj.txHash !== 'string' || !/^[0-9a-f]{64}$/i.test(obj.txHash)) {
    return { ok: false, error: 'X-PAYMENT txHash must be 64 hex characters.' };
  }
  if (typeof obj.from !== 'string' || !StrKey.isValidEd25519PublicKey(obj.from.trim())) {
    return { ok: false, error: 'X-PAYMENT from must be a valid Stellar Ed25519 public key.' };
  }
  if (typeof obj.nonce !== 'string' || !/^[0-9a-f]{32}$/i.test(obj.nonce)) {
    return { ok: false, error: 'X-PAYMENT nonce must be 32 hex characters.' };
  }

  return {
    ok: true,
    payment: {
      scheme: X402_SCHEME,
      network: expectedNetwork,
      txHash: obj.txHash.toLowerCase(),
      from: obj.from.trim(),
      nonce: obj.nonce.toLowerCase(),
    },
  };
}

/** Decode the base64 X-PAYMENT header and validate its fields. */
export function parseXPaymentHeader(header: string | Buffer, config: Config): XPaymentValidationResult {
  const decoded = decodeBase64Json(header);
  if (!decoded.ok) return { ok: false, error: decoded.error };
  return validateXPayment(decoded.value, config);
}

// ------------------------------------------------------------------ on-chain transfer verification

export type VerifyTransferResult =
  | { ok: true; tx: X402TxSummary }
  | { ok: false; code: string; reason: string; status: number };

function verifyFailure(code: string, reason: string, status = 402): VerifyTransferResult {
  return { ok: false, code, reason, status };
}

/** Safe stringification of an ScVal-derived argument for address comparison. */
function argToString(arg: unknown): string {
  return String(arg);
}

/**
 * Verify that an on-chain transaction is a successful SEP-41 `transfer` on the
 * configured token contract, from `payment.from` to `challenge.payTo`, for
 * exactly `challenge.amount` base units.
 *
 * Pure: takes the transaction summary (or null) and returns structured failures.
 */
export function verifyTransferTx(
  tx: X402TxSummary | null,
  challenge: Pick<X402Challenge, 'payTo' | 'amount'>,
  payment: Pick<X402Payment, 'from'>,
  config: Config,
): VerifyTransferResult {
  if (!tx) {
    return verifyFailure('X402_TX_NOT_FOUND', 'Payment transaction was not found on-chain.');
  }
  if (!tx.successful) {
    return verifyFailure('X402_TX_FAILED', 'Payment transaction failed on-chain.');
  }
  if (!Number.isFinite(tx.ledger) || tx.ledger <= 0) {
    return verifyFailure('X402_TX_UNCONFIRMED', 'Payment transaction has no confirmed ledger.');
  }
  const invoke = tx.invoke;
  if (!invoke) {
    return verifyFailure('X402_TX_NO_INVOKE', 'Payment transaction contains no contract invocation.');
  }
  if (invoke.contractId !== config.token.contractId) {
    return verifyFailure(
      'X402_TX_WRONG_CONTRACT',
      `Payment transaction invoked contract ${invoke.contractId}, expected token ${config.token.contractId}.`,
    );
  }
  if (invoke.fnName !== 'transfer') {
    return verifyFailure(
      'X402_TX_WRONG_FUNCTION',
      `Payment transaction called "${invoke.fnName}", expected "transfer".`,
    );
  }
  if (!Array.isArray(invoke.args) || invoke.args.length !== 3) {
    return verifyFailure(
      'X402_TX_BAD_ARGS',
      'Payment transfer must have exactly 3 arguments: from, to, amount.',
    );
  }

  const [fromArg, toArg, amountArg] = invoke.args;
  if (argToString(fromArg) !== payment.from) {
    return verifyFailure(
      'X402_TX_WRONG_PAYER',
      `Payment transfer payer ${argToString(fromArg)} does not match X-PAYMENT from ${payment.from}.`,
    );
  }
  if (argToString(toArg) !== challenge.payTo) {
    return verifyFailure(
      'X402_TX_WRONG_RECIPIENT',
      `Payment transfer recipient ${argToString(toArg)} does not match required payTo ${challenge.payTo}.`,
    );
  }

  let actual: bigint;
  let expected: bigint;
  try {
    actual = BigInt(argToString(amountArg));
    expected = BigInt(String(challenge.amount));
  } catch {
    return verifyFailure('X402_TX_BAD_AMOUNT', 'Payment transfer amount is not an integer.');
  }
  if (actual !== expected) {
    return verifyFailure(
      'X402_TX_WRONG_AMOUNT',
      `Payment transfer amount ${actual.toString()} does not match required amount ${expected.toString()}.`,
    );
  }

  return { ok: true, tx };
}

// ------------------------------------------------------------------ x402 receipt body

export interface BuildX402ReceiptInput {
  network: string;
  resource: string;
  payer: string;
  payee: string;
  amount: string | bigint;
  token: string;
  nonce: string;
  txHash: string;
  /** Delivered payload (UTF-8 string) whose sha256 becomes payload_hash. */
  payload: string;
  deliveredAt?: number;
}

/** Build the canonical x402 receipt body (unsigned). */
export function buildX402ReceiptBody(input: BuildX402ReceiptInput): X402ReceiptBody {
  return {
    v: 1,
    network: input.network,
    kind: 'x402',
    resource: input.resource,
    payer: input.payer,
    payee: input.payee,
    amount: input.amount.toString(),
    token: input.token,
    nonce: input.nonce,
    tx_hash: input.txHash.toLowerCase(),
    delivered_at: input.deliveredAt ?? nowSec(),
    payload_hash: sha256Hex(input.payload),
  };
}

export function x402ReceiptId(txHash: string): string {
  return `x402:${txHash.toLowerCase()}`;
}

// ------------------------------------------------------------------ demo data

interface DemoSignal {
  signal: 'BUY' | 'HOLD' | 'SELL';
  confidence: number;
  price: string;
}

const DEMO_SIGNALS: Record<string, DemoSignal> = {
  BTC: { signal: 'BUY', confidence: 78, price: '64250.00' },
  ETH: { signal: 'HOLD', confidence: 61, price: '3150.00' },
  TUSD: { signal: 'HOLD', confidence: 99, price: '1.00' },
};

function fallbackDemoSignal(symbol: string): DemoSignal {
  let hash = 0;
  for (let i = 0; i < symbol.length; i += 1) {
    hash = (hash * 31 + symbol.charCodeAt(i)) >>> 0;
  }
  const signals: Array<'BUY' | 'HOLD' | 'SELL'> = ['BUY', 'HOLD', 'SELL'];
  return {
    signal: signals[hash % signals.length],
    confidence: 50 + (hash % 45),
    price: (10 + (hash % 99_000) / 100).toFixed(2),
  };
}

export function normalizeX402Symbol(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().toUpperCase();
  if (!trimmed || !/^[A-Z0-9._/-]{1,16}$/.test(trimmed)) return 'TUSD';
  return trimmed;
}

/** Deterministic demo payload returned after payment succeeds. */
export function buildX402DemoData(input: {
  symbol?: string | null;
  challenge: Pick<X402Challenge, 'resource' | 'nonce' | 'amount' | 'assetCode' | 'assetDecimals'>;
  txHash: string;
  ledger: number;
  asOf?: number;
}): X402DemoData {
  const symbol = normalizeX402Symbol(input.symbol);
  const spec = DEMO_SIGNALS[symbol] ?? fallbackDemoSignal(symbol);
  return {
    resource: input.challenge.resource,
    symbol,
    pair: `${symbol}/USD`,
    signal: spec.signal,
    confidence: spec.confidence,
    price: spec.price,
    amount: input.challenge.amount,
    assetCode: input.challenge.assetCode,
    assetDecimals: input.challenge.assetDecimals,
    asOf: input.asOf ?? nowSec(),
    ledger: input.ledger,
    txHash: input.txHash.toLowerCase(),
    nonce: input.challenge.nonce,
    demo: true,
    disclaimer: 'Demo market data for the TrustLayer x402 paywall. Not financial advice.',
  };
}

/** Convert an arbitrary thrown error into an AppError when possible. */
export function asAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new AppError(500, 'INTERNAL_ERROR', message);
}
