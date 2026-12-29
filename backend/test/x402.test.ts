import { describe, it, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { Hono } from 'hono';
import { Keypair } from '@stellar/stellar-sdk';

import { Store } from '../src/db.js';
import { loadConfig, type Config, type SignerRole } from '../src/config.js';
import { AppError, upstream } from '../src/errors.js';
import {
  canonicalX402Receipt,
  sha256Hex,
  x402ReceiptHash,
  type SignedX402Receipt,
  type X402ReceiptBody,
} from '../src/receipts.js';
import {
  buildX402Challenge,
  buildX402DemoData,
  buildX402ReceiptBody,
  decodeBase64Json,
  encodeBase64Json,
  parseXPaymentHeader,
  validateXPayment,
  verifyTransferTx,
  x402ReceiptId,
  type X402Chain,
  type X402Challenge,
  type X402DemoData,
  type X402Payment,
  type X402TxSummary,
} from '../src/x402.js';
import { createX402Router } from '../src/routes/x402.js';

const OTHER_TOKEN = 'CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5';

interface X402ResponseBody {
  success: boolean;
  code?: string;
  error?: string;
  reason?: string;
  challenge?: X402Challenge;
  data?: X402DemoData;
  receipt?: SignedX402Receipt;
  receiptHash?: string;
  txHash?: string;
  ledger?: number;
  explorerUrl?: string;
  details?: Record<string, unknown>;
}

class FakeX402Chain implements X402Chain {
  txByHash = new Map<string, X402TxSummary | null>();
  txError: unknown = null;
  getTransactionCalls: string[] = [];
  sellerOverride: string | undefined = undefined;

  constructor(private readonly config: Config) {}

  publicKey(role: SignerRole): string {
    if (role === 'seller' && this.sellerOverride !== undefined) return this.sellerOverride;
    return this.config.signers[role].publicKey();
  }

  async getTransaction(hash: string): Promise<X402TxSummary | null> {
    this.getTransactionCalls.push(hash);
    if (this.txError) throw this.txError;
    const found = this.txByHash.get(hash);
    return found ?? null;
  }
}

const stores: Store[] = [];
afterEach(() => {
  while (stores.length > 0) {
    try {
      stores.pop()?.close();
    } catch {
      // already closed
    }
  }
});

function setup(configOverride?: Config) {
  const config = configOverride ?? loadConfig();
  const store = new Store(':memory:');
  stores.push(store);
  const chain = new FakeX402Chain(config);
  const app = new Hono();
  app.route('/api', createX402Router({ chain, store, config }));
  return { app, chain, store, config };
}

function decodeHeader(encoded: string): Record<string, unknown> {
  const decoded = decodeBase64Json(encoded);
  if (!decoded.ok) throw new Error(`Expected valid base64 JSON header: ${decoded.error}`);
  assert.ok(decoded.value && typeof decoded.value === 'object' && !Array.isArray(decoded.value));
  return decoded.value as Record<string, unknown>;
}

function makeTx(
  config: Config,
  txHash: string,
  from: string,
  overrides: Partial<X402TxSummary> = {},
): X402TxSummary {
  return {
    hash: txHash,
    successful: true,
    ledger: 123456,
    createdAt: 1797885000,
    sourceAccount: from,
    invoke: {
      contractId: config.token.contractId,
      fnName: 'transfer',
      args: [from, config.signers.seller.publicKey(), config.x402.price.toString()],
    },
    ...overrides,
  };
}

function paymentFor(
  config: Config,
  challenge: Pick<X402Challenge, 'nonce' | 'network'>,
  txHash: string,
  overrides: Partial<X402Payment> = {},
): X402Payment {
  return {
    scheme: 'exact',
    network: `stellar:${config.network}`,
    txHash,
    from: config.signers.buyer.publicKey(),
    nonce: challenge.nonce,
    ...overrides,
  };
}

async function getChallenge(app: Hono, url = '/api/x402/data') {
  const res = await app.request(url);
  assert.equal(res.status, 402);
  const header = res.headers.get('PAYMENT-REQUIRED');
  assert.ok(header, 'PAYMENT-REQUIRED header must be present');
  const body = (await res.json()) as X402ResponseBody;
  assert.ok(body.challenge, 'challenge must be in the 402 body');
  const fromHeader = decodeHeader(header);
  assert.deepEqual(fromHeader, body.challenge);
  return { res, header, body, challenge: body.challenge };
}

function sendHeader(app: Hono, headerValue: string, url = '/api/x402/data') {
  return app.request(url, { headers: { 'X-PAYMENT': headerValue } });
}

function sendPayment(app: Hono, payment: unknown, url = '/api/x402/data') {
  return sendHeader(app, encodeBase64Json(payment), url);
}

/** Runs a verification-failure case and asserts no payment/receipt rows were written. */
async function expectTransferRejection(opts: {
  mutate?: (tx: X402TxSummary) => void;
  tx?: X402TxSummary | null;
  expectedCode: string;
}) {
  const { app, chain, store, config } = setup();
  const { challenge } = await getChallenge(app);
  const txHash = 'b'.repeat(64);
  const buyer = config.signers.buyer.publicKey();
  let tx: X402TxSummary | null =
    opts.tx === undefined ? makeTx(config, txHash, buyer) : opts.tx;
  if (opts.mutate && tx) opts.mutate(tx);
  chain.txByHash.set(txHash, tx);
  const payment = paymentFor(config, challenge, txHash);
  const res = await sendPayment(app, payment);
  assert.equal(res.status, 402);
  const body = (await res.json()) as X402ResponseBody;
  assert.equal(body.success, false);
  assert.equal(body.code, opts.expectedCode);
  assert.equal(typeof body.error, 'string');
  assert.equal(body.data, undefined);
  assert.equal(store.getX402Payment(txHash), null);
  assert.equal(store.listReceipts('x402').length, 0);
  assert.equal(store.getX402Challenge(challenge.nonce)?.usedAt, null);
  assert.equal(chain.getTransactionCalls.length, 1);
}

// ------------------------------------------------------------------ pure helpers

describe('x402 base64 JSON header helpers', () => {
  it('round-trips UTF-8 JSON objects and accepts Buffer input', () => {
    const value = { scheme: 'exact', label: 'tést-✓', nested: { n: 1 } };
    const encoded = encodeBase64Json(value);
    const decoded = decodeBase64Json(encoded);
    assert.equal(decoded.ok, true);
    if (decoded.ok) assert.deepEqual(decoded.value, value);
    const fromBuffer = decodeBase64Json(Buffer.from(encoded, 'utf8'));
    assert.equal(fromBuffer.ok, true);
    if (fromBuffer.ok) assert.deepEqual(fromBuffer.value, value);
  });

  it('returns structured errors for malformed base64 and malformed JSON', () => {
    assert.equal(decodeBase64Json('not-base64!!!').ok, false);
    assert.equal(decodeBase64Json('').ok, false);
    assert.equal(decodeBase64Json('   ').ok, false);
    const badJson = Buffer.from('{not json', 'utf8').toString('base64');
    assert.equal(decodeBase64Json(badJson).ok, false);
  });
});

describe('x402 challenge builder (pure)', () => {
  it('builds a complete exact-scheme Stellar challenge with a deterministic nonce when supplied', () => {
    const config = loadConfig();
    const nonce = '1'.repeat(32);
    const challenge = buildX402Challenge({
      config,
      payTo: config.signers.seller.publicKey(),
      now: 1700000000,
      nonce,
    });
    assert.equal(challenge.x402Version, 1);
    assert.equal(challenge.scheme, 'exact');
    assert.equal(challenge.network, 'stellar:testnet');
    assert.equal(challenge.asset, config.token.contractId);
    assert.equal(challenge.assetCode, 'TUSD');
    assert.equal(challenge.assetDecimals, 7);
    assert.equal(challenge.amount, '500000');
    assert.equal(challenge.payTo, config.signers.seller.publicKey());
    assert.equal(challenge.resource, '/api/x402/data');
    assert.equal(challenge.description, config.x402.description);
    assert.equal(challenge.nonce, nonce);
    assert.equal(challenge.expiresAt, 1700000000 + config.x402.challengeTtlSec);
    assert.equal(challenge.maxTimeoutSeconds, config.x402.challengeTtlSec);
  });
});

describe('X-PAYMENT header validation (pure)', () => {
  const config = loadConfig();
  const validPayment = () => ({
    scheme: 'exact',
    network: `stellar:${config.network}`,
    txHash: 'A'.repeat(64),
    from: config.signers.buyer.publicKey(),
    nonce: 'B'.repeat(32),
  });

  it('accepts a valid header and normalizes txHash/nonce to lowercase', () => {
    const parsed = parseXPaymentHeader(encodeBase64Json(validPayment()), config);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.deepEqual(parsed.payment, {
        scheme: 'exact',
        network: 'stellar:testnet',
        txHash: 'a'.repeat(64),
        from: config.signers.buyer.publicKey(),
        nonce: 'b'.repeat(32),
      });
    }
  });

  it('rejects malformed headers and every invalid field', () => {
    assert.equal(parseXPaymentHeader('not-base64!!!', config).ok, false);
    const badJson = Buffer.from('{oops', 'utf8').toString('base64');
    assert.equal(parseXPaymentHeader(badJson, config).ok, false);
    assert.equal(validateXPayment('string', config).ok, false);
    assert.equal(validateXPayment(null, config).ok, false);
    assert.equal(validateXPayment([], config).ok, false);

    const cases: Array<Record<string, unknown>> = [
      { ...validPayment(), scheme: 'upto' },
      { ...validPayment(), scheme: 'exact', network: 'stellar:mainnet' },
      { ...validPayment(), txHash: 'abc' },
      { ...validPayment(), txHash: 'g'.repeat(64) },
      { ...validPayment(), from: 'not-an-address' },
      { ...validPayment(), nonce: 'short' },
      { ...validPayment(), nonce: 'z'.repeat(32) },
    ];
    for (const candidate of cases) {
      const result = validateXPayment(candidate, config);
      assert.equal(result.ok, false, JSON.stringify(candidate));
    }
    const missing = validPayment() as Record<string, unknown>;
    delete missing.nonce;
    assert.equal(validateXPayment(missing, config).ok, false);
  });
});

describe('verifyTransferTx (pure)', () => {
  function verifyWith(mutate?: (tx: X402TxSummary) => void) {
    const config = loadConfig();
    const buyer = config.signers.buyer.publicKey();
    const challenge = buildX402Challenge({
      config,
      payTo: config.signers.seller.publicKey(),
      now: 1700000000,
      nonce: '2'.repeat(32),
    });
    const payment = paymentFor(config, challenge, 'c'.repeat(64));
    const tx = makeTx(config, 'c'.repeat(64), buyer);
    if (mutate) mutate(tx);
    return verifyTransferTx(tx, challenge, payment, config);
  }

  it('accepts a matching successful transfer', () => {
    const result = verifyWith();
    assert.equal(result.ok, true);
  });

  it('rejects missing, failed, unconfirmed, non-invoking and wrong-contract transactions', () => {
    const config = loadConfig();
    const challenge = buildX402Challenge({
      config,
      payTo: config.signers.seller.publicKey(),
      now: 1700000000,
      nonce: '3'.repeat(32),
    });
    const payment = paymentFor(config, challenge, 'd'.repeat(64));
    assert.equal(verifyTransferTx(null, challenge, payment, config).ok, false);
    for (const mutate of [
      (tx: X402TxSummary) => {
        tx.successful = false;
      },
      (tx: X402TxSummary) => {
        tx.ledger = 0;
      },
      (tx: X402TxSummary) => {
        tx.invoke = null;
      },
      (tx: X402TxSummary) => {
        if (tx.invoke) tx.invoke.contractId = OTHER_TOKEN;
      },
      (tx: X402TxSummary) => {
        if (tx.invoke) tx.invoke.fnName = 'transfer_from';
      },
      (tx: X402TxSummary) => {
        if (tx.invoke) tx.invoke.args = tx.invoke.args.slice(0, 2);
      },
      (tx: X402TxSummary) => {
        if (tx.invoke) tx.invoke.args[0] = config.signers.arbiter.publicKey();
      },
      (tx: X402TxSummary) => {
        if (tx.invoke) tx.invoke.args[1] = config.signers.arbiter.publicKey();
      },
      (tx: X402TxSummary) => {
        if (tx.invoke) tx.invoke.args[2] = '499999';
      },
      (tx: X402TxSummary) => {
        if (tx.invoke) tx.invoke.args[2] = '500001';
      },
      (tx: X402TxSummary) => {
        if (tx.invoke) tx.invoke.args[2] = 'not-a-number';
      },
    ]) {
      const result = verifyWith(mutate);
      assert.equal(result.ok, false);
    }
  });
});

describe('buildX402DemoData and buildX402ReceiptBody (pure)', () => {
  it('normalizes symbols deterministically and defaults to TUSD', () => {
    const config = loadConfig();
    const challenge = buildX402Challenge({
      config,
      payTo: config.signers.seller.publicKey(),
      now: 1700000000,
      nonce: '4'.repeat(32),
    });
    const baseInput = {
      challenge,
      txHash: 'e'.repeat(64),
      ledger: 77,
      asOf: 1700000100,
    };
    const btc = buildX402DemoData({ ...baseInput, symbol: 'btc' });
    assert.equal(btc.symbol, 'BTC');
    assert.equal(btc.pair, 'BTC/USD');
    assert.equal(btc.signal, 'BUY');
    assert.equal(btc.price, '64250.00');
    assert.equal(btc.amount, '500000');
    assert.equal(btc.asOf, 1700000100);
    assert.deepEqual(btc, buildX402DemoData({ ...baseInput, symbol: ' BTC ' }));

    const fallback = buildX402DemoData({ ...baseInput, symbol: undefined });
    assert.equal(fallback.symbol, 'TUSD');
    assert.equal(fallback.price, '1.00');
    const invalid = buildX402DemoData({ ...baseInput, symbol: '<script>' });
    assert.equal(invalid.symbol, 'TUSD');
  });

  it('hashes the delivered payload and fills receipt body fields', () => {
    const config = loadConfig();
    const payload = JSON.stringify({ hello: 'world' });
    const bodyFields = buildX402ReceiptBody({
      network: config.network,
      resource: config.x402.resource,
      payer: config.signers.buyer.publicKey(),
      payee: config.signers.seller.publicKey(),
      amount: '500000',
      token: config.token.contractId,
      nonce: '5'.repeat(32),
      txHash: 'F'.repeat(64),
      payload,
      deliveredAt: 1700000200,
    });
    assert.equal(bodyFields.v, 1);
    assert.equal(bodyFields.kind, 'x402');
    assert.equal(bodyFields.tx_hash, 'f'.repeat(64));
    assert.equal(bodyFields.payload_hash, sha256Hex(payload));
    assert.equal(bodyFields.delivered_at, 1700000200);
    assert.equal(x402ReceiptId('F'.repeat(64)), `x402:${'f'.repeat(64)}`);
  });
});

// ------------------------------------------------------------------ routes: challenge

describe('x402 paywall routes (fake chain, in-memory store)', () => {
  it('returns 402 with a PAYMENT-REQUIRED challenge header and persists the challenge', async () => {
    const { app, store, config } = setup();
    const before = Math.floor(Date.now() / 1000);
    const { res, header, challenge, body } = await getChallenge(app, '/api/x402/data?symbol=BTC');
    const after = Math.floor(Date.now() / 1000);

    assert.equal(body.success, false);
    assert.equal(body.code, 'PAYMENT_REQUIRED');
    assert.equal(res.headers.get('Access-Control-Expose-Headers'), 'PAYMENT-REQUIRED, X-PAYMENT-RESPONSE');
    assert.equal(challenge.x402Version, 1);
    assert.equal(challenge.scheme, 'exact');
    assert.equal(challenge.network, `stellar:${config.network}`);
    assert.equal(challenge.asset, config.token.contractId);
    assert.equal(challenge.assetCode, 'TUSD');
    assert.equal(challenge.assetDecimals, 7);
    assert.equal(challenge.amount, config.x402.price.toString());
    assert.equal(challenge.payTo, config.signers.seller.publicKey());
    assert.equal(challenge.resource, config.x402.resource);
    assert.equal(challenge.description, config.x402.description);
    assert.match(challenge.nonce, /^[0-9a-f]{32}$/);
    assert.equal(challenge.maxTimeoutSeconds, config.x402.challengeTtlSec);
    assert.ok(
      challenge.expiresAt >= before + config.x402.challengeTtlSec - 1 &&
        challenge.expiresAt <= after + config.x402.challengeTtlSec + 1,
      `expiresAt ${challenge.expiresAt} should be ~now + ttl`,
    );
    assert.deepEqual(decodeHeader(header), challenge);

    const row = store.getX402Challenge(challenge.nonce);
    assert.ok(row);
    assert.equal(row.resource, challenge.resource);
    assert.equal(row.amount, challenge.amount);
    assert.equal(row.payTo, challenge.payTo);
    assert.equal(row.asset, challenge.asset);
    assert.equal(row.network, challenge.network);
    assert.equal(row.expiresAt, challenge.expiresAt);
    assert.equal(row.usedAt, null);
    assert.ok(row.createdAt >= before && row.createdAt <= after);
  });

  it('serves the /x402/challenge alias with a fresh persisted challenge and no payments', async () => {
    const { app, store } = setup();
    const first = await getChallenge(app, '/api/x402/data');
    const second = await getChallenge(app, '/api/x402/challenge');
    assert.notEqual(first.challenge.nonce, second.challenge.nonce);
    assert.ok(store.getX402Challenge(second.challenge.nonce));
    assert.equal(store.listReceipts('x402').length, 0);
  });

  it('returns 503 NOT_DEPLOYED when the token contract id is missing', async () => {
    const base = loadConfig();
    const config: Config = { ...base, token: { ...base.token, contractId: '' } };
    const { app, store } = setup(config);
    const res = await app.request('/api/x402/data');
    assert.equal(res.status, 503);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, false);
    assert.equal(body.code, 'NOT_DEPLOYED');
    assert.equal(store.listReceipts().length, 0);
  });

  it('returns 503 NOT_DEPLOYED when the seller account (payTo) is missing', async () => {
    const { app, chain, store } = setup();
    chain.sellerOverride = '';
    const res = await app.request('/api/x402/data');
    assert.equal(res.status, 503);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, false);
    assert.equal(body.code, 'NOT_DEPLOYED');
    assert.equal(store.listReceipts().length, 0);
  });

  // ------------------------------------------------------------------ routes: happy path

  it('runs 402 -> pay -> 200 with data, signed receipt, headers, store rows and ledger entry', async () => {
    const { app, chain, store, config } = setup();
    const { challenge } = await getChallenge(app, '/api/x402/data?symbol=BTC');
    const buyer = config.signers.buyer.publicKey();
    const seller = config.signers.seller.publicKey();
    const txHash = 'c'.repeat(64);
    chain.txByHash.set(txHash, makeTx(config, txHash, buyer));

    const payment = paymentFor(config, challenge, txHash);
    const res = await sendPayment(app, payment, '/api/x402/data?symbol=BTC');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Expose-Headers'), 'PAYMENT-REQUIRED, X-PAYMENT-RESPONSE');
    const paymentResponseHeader = res.headers.get('X-PAYMENT-RESPONSE');
    assert.ok(paymentResponseHeader, 'X-PAYMENT-RESPONSE header must be present');

    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, true);
    assert.equal(body.txHash, txHash);
    assert.equal(body.ledger, 123456);
    assert.equal(body.explorerUrl, `${config.explorerBase}/tx/${txHash}`);
    assert.ok(body.data);
    assert.equal(body.data.symbol, 'BTC');
    assert.equal(body.data.pair, 'BTC/USD');
    assert.equal(body.data.signal, 'BUY');
    assert.equal(body.data.amount, '500000');
    assert.equal(body.data.assetCode, 'TUSD');
    assert.equal(body.data.txHash, txHash);
    assert.equal(body.data.ledger, 123456);
    assert.equal(body.data.nonce, challenge.nonce);

    assert.ok(body.receipt);
    const receipt = body.receipt;
    assert.equal(receipt.v, 1);
    assert.equal(receipt.network, config.network);
    assert.equal(receipt.kind, 'x402');
    assert.equal(receipt.resource, config.x402.resource);
    assert.equal(receipt.payer, buyer);
    assert.equal(receipt.payee, seller);
    assert.equal(receipt.amount, '500000');
    assert.equal(receipt.token, config.token.contractId);
    assert.equal(receipt.nonce, challenge.nonce);
    assert.equal(receipt.tx_hash, txHash);
    assert.equal(receipt.payload_hash, sha256Hex(JSON.stringify(body.data)));
    assert.equal(receipt.signer, seller);
    assert.ok(receipt.signature.length > 0);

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
    const canonical = canonicalX402Receipt(receiptBody);
    const sellerKey = Keypair.fromPublicKey(seller);
    assert.equal(
      sellerKey.verify(Buffer.from(canonical, 'utf8'), Buffer.from(receipt.signature, 'base64')),
      true,
      'seller ed25519 signature must verify over the canonical receipt body',
    );
    assert.equal(body.receiptHash, x402ReceiptHash(receiptBody));

    const decodedResponse = decodeBase64Json(paymentResponseHeader);
    assert.equal(decodedResponse.ok, true);
    if (decodedResponse.ok) assert.deepEqual(decodedResponse.value, receipt);

    // Store rows: payment, consumed challenge, receipt ledger entry.
    const paymentRow = store.getX402Payment(txHash);
    assert.ok(paymentRow);
    assert.equal(paymentRow.txHash, txHash);
    assert.equal(paymentRow.nonce, challenge.nonce);
    assert.equal(paymentRow.resource, config.x402.resource);
    assert.equal(paymentRow.payer, buyer);
    assert.equal(paymentRow.payee, seller);
    assert.equal(paymentRow.amount, '500000');
    assert.equal(paymentRow.ledger, 123456);

    const usedRow = store.getX402Challenge(challenge.nonce);
    assert.ok(usedRow);
    assert.equal(typeof usedRow.usedAt, 'number');
    assert.ok((usedRow.usedAt ?? 0) > 0);

    const receipts = store.listReceipts('x402');
    assert.equal(receipts.length, 1);
    const row = receipts[0];
    assert.equal(row.id, `x402:${txHash}`);
    assert.equal(row.kind, 'x402');
    assert.equal(row.jobId, null);
    assert.equal(row.resource, config.x402.resource);
    assert.equal(row.payer, buyer);
    assert.equal(row.payee, seller);
    assert.equal(row.amount, '500000');
    assert.equal(row.token, config.token.contractId);
    assert.equal(row.payloadHash, receipt.payload_hash);
    assert.equal(row.receiptHash, body.receiptHash);
    assert.equal(row.signature, receipt.signature);
    assert.equal(row.signer, seller);
    assert.equal(row.canonical, canonical);
    assert.equal(row.txHash, txHash);
    assert.equal(row.verified, true);
    assert.ok(row.receiptJson);
    assert.deepEqual(JSON.parse(row.receiptJson ?? '{}'), receipt);
    assert.equal(store.getReceipt(`x402:${txHash}`)?.receiptHash, body.receiptHash);
  });

  it('pays a challenge issued by the /x402/challenge alias and defaults symbol to TUSD', async () => {
    const { app, chain, config } = setup();
    const { challenge } = await getChallenge(app, '/api/x402/challenge');
    const buyer = config.signers.buyer.publicKey();
    const txHash = 'd'.repeat(64);
    chain.txByHash.set(txHash, makeTx(config, txHash, buyer));
    const res = await sendPayment(app, paymentFor(config, challenge, txHash));
    assert.equal(res.status, 200);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, true);
    assert.equal(body.data?.symbol, 'TUSD');
  });

  it('uses the symbol query parameter case-insensitively', async () => {
    const { app, chain, config } = setup();
    const { challenge } = await getChallenge(app);
    const buyer = config.signers.buyer.publicKey();
    const txHash = 'e'.repeat(64);
    chain.txByHash.set(txHash, makeTx(config, txHash, buyer));
    const res = await sendPayment(app, paymentFor(config, challenge, txHash), '/api/x402/data?symbol=eth');
    assert.equal(res.status, 200);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.data?.symbol, 'ETH');
    assert.equal(body.data?.pair, 'ETH/USD');
  });

  // ------------------------------------------------------------------ routes: replay / challenge errors

  it('rejects replay of the same txHash with a fresh challenge (409 X402_REPLAY) and writes nothing', async () => {
    const { app, chain, store, config } = setup();
    const buyer = config.signers.buyer.publicKey();
    const txHash = '1'.repeat(64);
    chain.txByHash.set(txHash, makeTx(config, txHash, buyer));

    const first = await getChallenge(app);
    const okRes = await sendPayment(app, paymentFor(config, first.challenge, txHash));
    assert.equal(okRes.status, 200);

    const second = await getChallenge(app);
    const replayRes = await sendPayment(app, paymentFor(config, second.challenge, txHash));
    assert.equal(replayRes.status, 409);
    const replayBody = (await replayRes.json()) as X402ResponseBody;
    assert.equal(replayBody.success, false);
    assert.equal(replayBody.code, 'X402_REPLAY');
    assert.equal(replayBody.data, undefined);

    // Fresh challenge was not consumed; payment row still belongs to the first nonce.
    assert.equal(store.getX402Challenge(second.challenge.nonce)?.usedAt, null);
    assert.equal(store.getX402Payment(txHash)?.nonce, first.challenge.nonce);
    assert.equal(store.listReceipts('x402').length, 1);
    assert.equal(chain.getTransactionCalls.length, 1, 'replay guard should reject before RPC');
  });

  it('rejects replay of the same challenge/header with 409 X402_REPLAY and no data', async () => {
    const { app, chain, store, config } = setup();
    const buyer = config.signers.buyer.publicKey();
    const txHash = '2'.repeat(64);
    chain.txByHash.set(txHash, makeTx(config, txHash, buyer));
    const { challenge } = await getChallenge(app);
    const header = encodeBase64Json(paymentFor(config, challenge, txHash));
    const okRes = await sendHeader(app, header);
    assert.equal(okRes.status, 200);
    const replayRes = await sendHeader(app, header);
    assert.equal(replayRes.status, 409);
    const replayBody = (await replayRes.json()) as X402ResponseBody;
    assert.equal(replayBody.success, false);
    assert.equal(replayBody.code, 'X402_REPLAY');
    assert.equal(replayBody.data, undefined);
    assert.equal(store.listReceipts('x402').length, 1);
    assert.equal(chain.getTransactionCalls.length, 1);
  });

  it('returns 402 X402_CHALLENGE_UNKNOWN for an unknown nonce without calling the chain', async () => {
    const { app, chain, store, config } = setup();
    const config2 = config;
    const payment = paymentFor(
      config2,
      { nonce: 'f'.repeat(32), network: `stellar:${config2.network}` },
      '3'.repeat(64),
    );
    const res = await sendPayment(app, payment);
    assert.equal(res.status, 402);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, false);
    assert.equal(body.code, 'X402_CHALLENGE_UNKNOWN');
    assert.equal(body.data, undefined);
    assert.equal(chain.getTransactionCalls.length, 0);
    assert.equal(store.listReceipts('x402').length, 0);
  });

  it('returns 402 X402_CHALLENGE_EXPIRED for an expired challenge and writes nothing', async () => {
    const { app, chain, store, config } = setup();
    const buyer = config.signers.buyer.publicKey();
    const nonce = 'a'.repeat(32);
    const now = Math.floor(Date.now() / 1000);
    store.addX402Challenge({
      nonce,
      resource: config.x402.resource,
      amount: config.x402.price.toString(),
      payTo: config.signers.seller.publicKey(),
      asset: config.token.contractId,
      network: `stellar:${config.network}`,
      expiresAt: now - 10,
      usedAt: null,
      createdAt: now - 610,
    });
    const txHash = '4'.repeat(64);
    chain.txByHash.set(txHash, makeTx(config, txHash, buyer));
    const res = await sendPayment(
      app,
      paymentFor(config, { nonce, network: `stellar:${config.network}` }, txHash),
    );
    assert.equal(res.status, 402);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, false);
    assert.equal(body.code, 'X402_CHALLENGE_EXPIRED');
    assert.equal(body.data, undefined);
    assert.equal(store.getX402Payment(txHash), null);
    assert.equal(store.listReceipts('x402').length, 0);
    assert.equal(store.getX402Challenge(nonce)?.usedAt, null);
    assert.equal(chain.getTransactionCalls.length, 0);
  });

  it('rejects a challenge whose resource does not match the configured resource', async () => {
    const { app, chain, store, config } = setup();
    const buyer = config.signers.buyer.publicKey();
    const nonce = 'b'.repeat(32);
    const now = Math.floor(Date.now() / 1000);
    store.addX402Challenge({
      nonce,
      resource: '/api/other',
      amount: config.x402.price.toString(),
      payTo: config.signers.seller.publicKey(),
      asset: config.token.contractId,
      network: `stellar:${config.network}`,
      expiresAt: now + 600,
      usedAt: null,
      createdAt: now,
    });
    const txHash = '5'.repeat(64);
    chain.txByHash.set(txHash, makeTx(config, txHash, buyer));
    const res = await sendPayment(
      app,
      paymentFor(config, { nonce, network: `stellar:${config.network}` }, txHash),
    );
    assert.equal(res.status, 400);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, false);
    assert.equal(body.code, 'X402_RESOURCE_MISMATCH');
    assert.equal(store.getX402Payment(txHash), null);
    assert.equal(store.listReceipts('x402').length, 0);
    assert.equal(chain.getTransactionCalls.length, 0);
  });

  it('rejects a stored challenge that no longer matches current config (amount mismatch)', async () => {
    const { app, chain, store, config } = setup();
    const buyer = config.signers.buyer.publicKey();
    const nonce = 'c'.repeat(32);
    const now = Math.floor(Date.now() / 1000);
    store.addX402Challenge({
      nonce,
      resource: config.x402.resource,
      amount: '999999',
      payTo: config.signers.seller.publicKey(),
      asset: config.token.contractId,
      network: `stellar:${config.network}`,
      expiresAt: now + 600,
      usedAt: null,
      createdAt: now,
    });
    const txHash = '6'.repeat(64);
    chain.txByHash.set(txHash, makeTx(config, txHash, buyer));
    const res = await sendPayment(
      app,
      paymentFor(config, { nonce, network: `stellar:${config.network}` }, txHash),
    );
    assert.equal(res.status, 400);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, false);
    assert.equal(body.code, 'X402_CHALLENGE_MISMATCH');
    assert.equal(store.listReceipts('x402').length, 0);
    assert.equal(chain.getTransactionCalls.length, 0);
  });

  // ------------------------------------------------------------------ routes: malformed X-PAYMENT

  it('returns 400 X402_BAD_PAYMENT for non-base64 and bad JSON headers without writes', async () => {
    const { app, chain, store } = setup();
    for (const headerValue of [
      'not-base64!!!',
      '',
      Buffer.from('{bad json', 'utf8').toString('base64'),
      Buffer.from('[]', 'utf8').toString('base64'),
      Buffer.from('"just-a-string"', 'utf8').toString('base64'),
    ]) {
      const res = await sendHeader(app, headerValue);
      assert.equal(res.status, 400);
      const body = (await res.json()) as X402ResponseBody;
      assert.equal(body.success, false);
      assert.equal(body.code, 'X402_BAD_PAYMENT');
      assert.equal(typeof body.error, 'string');
      assert.equal(body.data, undefined);
    }
    assert.equal(chain.getTransactionCalls.length, 0);
    assert.equal(store.listReceipts('x402').length, 0);
  });

  it('returns 400 X402_BAD_PAYMENT for invalid payment fields without writes', async () => {
    const { app, chain, store, config } = setup();
    const valid = paymentFor(
      config,
      { nonce: 'd'.repeat(32), network: `stellar:${config.network}` },
      '7'.repeat(64),
    );
    const cases: Array<Record<string, unknown>> = [
      { ...valid, scheme: 'other' },
      { ...valid, network: 'stellar:mainnet' },
      { ...valid, txHash: 'xyz' },
      { ...valid, txHash: 'g'.repeat(64) },
      { ...valid, from: 'not-a-public-key' },
      { ...valid, nonce: 'too-short' },
    ];
    const missing = { ...valid } as Record<string, unknown>;
    delete missing.from;
    cases.push(missing);
    for (const candidate of cases) {
      const res = await sendPayment(app, candidate);
      assert.equal(res.status, 400, JSON.stringify(candidate));
      const body = (await res.json()) as X402ResponseBody;
      assert.equal(body.success, false);
      assert.equal(body.code, 'X402_BAD_PAYMENT');
      assert.equal(body.data, undefined);
    }
    assert.equal(chain.getTransactionCalls.length, 0);
    assert.equal(store.listReceipts('x402').length, 0);
  });

  // ------------------------------------------------------------------ routes: transfer verification failures

  it('rejects a wrong amount (less) with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        if (tx.invoke) tx.invoke.args[2] = '499999';
      },
      expectedCode: 'X402_TX_WRONG_AMOUNT',
    });
  });

  it('rejects a wrong amount (more) with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        if (tx.invoke) tx.invoke.args[2] = '500001';
      },
      expectedCode: 'X402_TX_WRONG_AMOUNT',
    });
  });

  it('rejects a wrong recipient with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        if (tx.invoke) tx.invoke.args[1] = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
      },
      expectedCode: 'X402_TX_WRONG_RECIPIENT',
    });
  });

  it('rejects a wrong payer with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        if (tx.invoke) tx.invoke.args[0] = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
      },
      expectedCode: 'X402_TX_WRONG_PAYER',
    });
  });

  it('rejects a wrong token contract with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        if (tx.invoke) tx.invoke.contractId = OTHER_TOKEN;
      },
      expectedCode: 'X402_TX_WRONG_CONTRACT',
    });
  });

  it('rejects a wrong contract function with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        if (tx.invoke) tx.invoke.fnName = 'approve';
      },
      expectedCode: 'X402_TX_WRONG_FUNCTION',
    });
  });

  it('rejects a failed transaction with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        tx.successful = false;
      },
      expectedCode: 'X402_TX_FAILED',
    });
  });

  it('rejects a missing transaction (null) with 402 and no rows', async () => {
    await expectTransferRejection({ tx: null, expectedCode: 'X402_TX_NOT_FOUND' });
  });

  it('rejects a transaction with no contract invoke with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        tx.invoke = null;
      },
      expectedCode: 'X402_TX_NO_INVOKE',
    });
  });

  it('rejects a transaction with the wrong number of args with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        if (tx.invoke) tx.invoke.args = tx.invoke.args.slice(0, 2);
      },
      expectedCode: 'X402_TX_BAD_ARGS',
    });
  });

  it('rejects a transaction with an unconfirmed ledger (0) with 402 and no rows', async () => {
    await expectTransferRejection({
      mutate: (tx) => {
        tx.ledger = 0;
      },
      expectedCode: 'X402_TX_UNCONFIRMED',
    });
  });

  // ------------------------------------------------------------------ routes: RPC errors

  it('propagates chain AppError 502 with no writes', async () => {
    const { app, chain, store, config } = setup();
    const { challenge } = await getChallenge(app);
    const txHash = '8'.repeat(64);
    chain.txError = upstream('RPC_UNAVAILABLE', 'Soroban RPC unavailable: timeout', { rpc: 'down' });
    const res = await sendPayment(app, paymentFor(config, challenge, txHash));
    assert.equal(res.status, 502);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, false);
    assert.equal(body.code, 'RPC_UNAVAILABLE');
    assert.equal(body.error, 'Soroban RPC unavailable: timeout');
    assert.deepEqual(body.details, { rpc: 'down' });
    assert.equal(body.data, undefined);
    assert.equal(store.getX402Payment(txHash), null);
    assert.equal(store.listReceipts('x402').length, 0);
    assert.equal(store.getX402Challenge(challenge.nonce)?.usedAt, null);
  });

  it('maps unexpected chain errors to 500 with no writes', async () => {
    const { app, chain, store, config } = setup();
    const { challenge } = await getChallenge(app);
    const txHash = '9'.repeat(64);
    chain.txError = new Error('boom');
    const res = await sendPayment(app, paymentFor(config, challenge, txHash));
    assert.equal(res.status, 500);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, false);
    assert.equal(body.code, 'INTERNAL_ERROR');
    assert.equal(store.getX402Payment(txHash), null);
    assert.equal(store.listReceipts('x402').length, 0);
    assert.equal(store.getX402Challenge(challenge.nonce)?.usedAt, null);
  });

  it('propagates AppError from chain.publicKey with no writes', async () => {
    const base = loadConfig();
    const store = new Store(':memory:');
    stores.push(store);
    const chain = new FakeX402Chain(base);
    chain.publicKey = () => {
      throw new AppError(503, 'NOT_DEPLOYED', 'seller key unavailable');
    };
    const app = new Hono();
    app.route('/api', createX402Router({ chain, store, config: base }));
    const res = await app.request('/api/x402/data');
    assert.equal(res.status, 503);
    const body = (await res.json()) as X402ResponseBody;
    assert.equal(body.success, false);
    assert.equal(body.code, 'NOT_DEPLOYED');
    assert.equal(store.listReceipts().length, 0);
  });
});
