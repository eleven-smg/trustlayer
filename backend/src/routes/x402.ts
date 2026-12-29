import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Config } from '../config.js';
import { Store } from '../db.js';
import { nowSec } from '../domain.js';
import { AppError } from '../errors.js';
import {
  canonicalX402Receipt,
  signX402Receipt,
  x402ReceiptHash,
} from '../receipts.js';
import {
  buildX402Challenge,
  buildX402DemoData,
  buildX402ReceiptBody,
  encodeBase64Json,
  parseXPaymentHeader,
  verifyTransferTx,
  x402Network,
  x402ReceiptId,
  type X402Chain,
} from '../x402.js';

export interface X402RouterDeps {
  chain: X402Chain;
  store: Store;
  config: Config;
}

type X402Status = 200 | 400 | 402 | 403 | 404 | 409 | 422 | 500 | 502 | 503 | 504;

function respond(
  c: Context,
  status: X402Status,
  body: unknown,
  headers: Record<string, string> = {},
) {
  c.header('Access-Control-Expose-Headers', 'PAYMENT-REQUIRED, X-PAYMENT-RESPONSE');
  for (const [name, value] of Object.entries(headers)) {
    c.header(name, value);
  }
  return c.json(body, status);
}

function errorResponse(c: Context, err: unknown) {
  const isApp = err instanceof AppError;
  const status = isApp ? err.status : 500;
  const payload = {
    success: false as const,
    code: isApp ? err.code : 'INTERNAL_ERROR',
    error: err instanceof Error ? err.message : String(err),
    ...(isApp ? { details: err.details } : {}),
  };
  if (status === 400) return respond(c, 400, payload);
  if (status === 402) return respond(c, 402, payload);
  if (status === 403) return respond(c, 403, payload);
  if (status === 404) return respond(c, 404, payload);
  if (status === 409) return respond(c, 409, payload);
  if (status === 422) return respond(c, 422, payload);
  if (status === 502) return respond(c, 502, payload);
  if (status === 503) return respond(c, 503, payload);
  if (status === 504) return respond(c, 504, payload);
  return respond(c, 500, payload);
}

function challengeConfigMismatch(
  row: { network: string; asset: string; payTo: string; amount: string },
  config: Config,
  payTo: string,
): string | null {
  if (row.network !== x402Network(config)) {
    return `Challenge network "${row.network}" does not match "${x402Network(config)}".`;
  }
  if (row.asset !== config.token.contractId) {
    return `Challenge asset "${row.asset}" does not match token contract "${config.token.contractId}".`;
  }
  if (row.payTo !== payTo) {
    return `Challenge payTo "${row.payTo}" does not match seller account "${payTo}".`;
  }
  if (row.amount !== config.x402.price.toString()) {
    return `Challenge amount "${row.amount}" does not match current price "${config.x402.price.toString()}".`;
  }
  return null;
}

export function createX402Router(deps: X402RouterDeps): Hono {
  const { chain, store, config } = deps;
  const router = new Hono();

  async function handlePremiumRequest(c: Context) {
    try {
      const payTo = chain.publicKey('seller');
      if (!config.token.contractId || !payTo) {
        return respond(c, 503, {
          success: false,
          code: 'NOT_DEPLOYED',
          error: 'x402 paywall is not configured: token contract id or seller account is missing.',
          details: { tokenContractId: config.token.contractId, payTo },
        });
      }

      const paymentHeader = c.req.header('x-payment');
      if (paymentHeader === undefined) {
        const now = nowSec();
        const challenge = buildX402Challenge({ config, payTo, now });
        store.addX402Challenge({
          nonce: challenge.nonce,
          resource: challenge.resource,
          amount: challenge.amount,
          payTo: challenge.payTo,
          asset: challenge.asset,
          network: challenge.network,
          expiresAt: challenge.expiresAt,
          usedAt: null,
          createdAt: now,
        });
        return respond(
          c,
          402,
          {
            success: false,
            code: 'PAYMENT_REQUIRED',
            error: 'Payment required. Send a Stellar token transfer and retry with X-PAYMENT.',
            challenge,
          },
          { 'PAYMENT-REQUIRED': encodeBase64Json(challenge) },
        );
      }

      const parsed = parseXPaymentHeader(paymentHeader, config);
      if (!parsed.ok) {
        return respond(c, 400, {
          success: false,
          code: 'X402_BAD_PAYMENT',
          error: parsed.error,
        });
      }
      const payment = parsed.payment;
      const now = nowSec();

      const challenge = store.getX402Challenge(payment.nonce);
      if (!challenge) {
        return respond(c, 402, {
          success: false,
          code: 'X402_CHALLENGE_UNKNOWN',
          error: 'No challenge exists for this nonce. Request a fresh challenge.',
          details: { nonce: payment.nonce },
        });
      }
      if (challenge.usedAt !== null) {
        return respond(c, 409, {
          success: false,
          code: 'X402_REPLAY',
          error: 'This challenge has already been used.',
          details: { nonce: payment.nonce, usedAt: challenge.usedAt },
        });
      }
      if (challenge.expiresAt <= now) {
        return respond(c, 402, {
          success: false,
          code: 'X402_CHALLENGE_EXPIRED',
          error: 'This challenge has expired. Request a fresh challenge.',
          details: { nonce: payment.nonce, expiresAt: challenge.expiresAt },
        });
      }
      if (challenge.resource !== config.x402.resource) {
        return respond(c, 400, {
          success: false,
          code: 'X402_RESOURCE_MISMATCH',
          error: `Challenge resource "${challenge.resource}" does not match "${config.x402.resource}".`,
          details: { expected: config.x402.resource, actual: challenge.resource },
        });
      }
      const mismatch = challengeConfigMismatch(challenge, config, payTo);
      if (mismatch) {
        return respond(c, 400, {
          success: false,
          code: 'X402_CHALLENGE_MISMATCH',
          error: mismatch,
          details: { nonce: challenge.nonce },
        });
      }

      if (store.getX402Payment(payment.txHash)) {
        return respond(c, 409, {
          success: false,
          code: 'X402_REPLAY',
          error: 'Payment transaction has already been used.',
          details: { txHash: payment.txHash },
        });
      }

      // Any RPC AppError (e.g. 502 RPC_UNAVAILABLE) propagates untouched; no writes have happened.
      const tx = await chain.getTransaction(payment.txHash);
      const verification = verifyTransferTx(tx, challenge, payment, config);
      if (!verification.ok) {
        return respond(c, 402, {
          success: false,
          code: verification.code,
          error: verification.reason,
          reason: verification.reason,
          details: { nonce: payment.nonce, txHash: payment.txHash },
        });
      }

      // Build all deterministic outputs before consuming the challenge or payment.
      const data = buildX402DemoData({
        symbol: c.req.query('symbol'),
        challenge: {
          resource: challenge.resource,
          nonce: challenge.nonce,
          amount: challenge.amount,
          assetCode: config.token.code,
          assetDecimals: config.token.decimals,
        },
        txHash: payment.txHash,
        ledger: verification.tx.ledger,
        asOf: now,
      });
      const payload = JSON.stringify(data);
      const receiptBody = buildX402ReceiptBody({
        network: config.network,
        resource: challenge.resource,
        payer: payment.from,
        payee: challenge.payTo,
        amount: challenge.amount,
        token: config.token.contractId,
        nonce: challenge.nonce,
        txHash: payment.txHash,
        payload,
        deliveredAt: now,
      });
      const signedReceipt = signX402Receipt(receiptBody, config.signers.seller);
      const canonical = canonicalX402Receipt(receiptBody);
      const receiptHash = x402ReceiptHash(receiptBody);

      const inserted = store.addX402Payment({
        txHash: payment.txHash,
        nonce: payment.nonce,
        resource: challenge.resource,
        payer: payment.from,
        payee: challenge.payTo,
        amount: challenge.amount,
        ledger: verification.tx.ledger,
        createdAt: now,
      });
      if (!inserted) {
        return respond(c, 409, {
          success: false,
          code: 'X402_REPLAY',
          error: 'Payment transaction has already been used.',
          details: { txHash: payment.txHash },
        });
      }
      store.markX402ChallengeUsed(payment.nonce, now);
      store.addReceipt({
        id: x402ReceiptId(payment.txHash),
        kind: 'x402',
        jobId: null,
        resource: challenge.resource,
        payer: payment.from,
        payee: challenge.payTo,
        amount: challenge.amount,
        token: config.token.contractId,
        payloadHash: receiptBody.payload_hash,
        receiptHash,
        signature: signedReceipt.signature,
        signer: signedReceipt.signer,
        canonical,
        receiptJson: JSON.stringify(signedReceipt),
        txHash: payment.txHash,
        verified: true,
        createdAt: now,
      });

      const explorerUrl = `${config.explorerBase.replace(/\/+$/, '')}/tx/${payment.txHash}`;
      return respond(
        c,
        200,
        {
          success: true,
          data,
          receipt: signedReceipt,
          txHash: payment.txHash,
          ledger: verification.tx.ledger,
          explorerUrl,
          receiptHash,
        },
        { 'X-PAYMENT-RESPONSE': encodeBase64Json(signedReceipt) },
      );
    } catch (err) {
      return errorResponse(c, err);
    }
  }

  router.get('/x402/data', handlePremiumRequest);
  router.get('/x402/challenge', handlePremiumRequest);

  /**
   * Demo-mode playground helper: sends the buyer's real SEP-41 transfer for an
   * existing challenge and returns the X-PAYMENT payload for the client to
   * retry `GET /api/x402/data` with. Disabled outside demo asset mode.
   */
  router.post('/x402/demo-pay', async (c) => {
    try {
      if (config.assetMode !== 'demo') {
        return respond(c, 403, {
          success: false,
          code: 'DEMO_ONLY',
          error: 'The demo-pay helper is only available in demo asset mode. Sign the transfer with a wallet instead.',
        });
      }
      if (!chain.transferToken) {
        return respond(c, 503, {
          success: false,
          code: 'NOT_SUPPORTED',
          error: 'This chain adapter does not support the demo-pay transfer helper.',
        });
      }
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const nonce = typeof body.nonce === 'string' ? body.nonce.trim().toLowerCase() : '';
      if (!/^[0-9a-f]{32}$/.test(nonce)) {
        return respond(c, 400, {
          success: false,
          code: 'X402_BAD_NONCE',
          error: 'nonce must be 32 hex characters from a PAYMENT-REQUIRED challenge.',
        });
      }
      const challenge = store.getX402Challenge(nonce);
      if (!challenge) {
        return respond(c, 404, {
          success: false,
          code: 'X402_CHALLENGE_UNKNOWN',
          error: 'No challenge exists for this nonce. Request a fresh challenge.',
        });
      }
      if (challenge.usedAt !== null) {
        return respond(c, 409, {
          success: false,
          code: 'X402_REPLAY',
          error: 'This challenge has already been used.',
          details: { nonce, usedAt: challenge.usedAt },
        });
      }
      const now = nowSec();
      if (challenge.expiresAt <= now) {
        return respond(c, 402, {
          success: false,
          code: 'X402_CHALLENGE_EXPIRED',
          error: 'This challenge has expired. Request a fresh challenge.',
          details: { nonce, expiresAt: challenge.expiresAt },
        });
      }
      const payTo = chain.publicKey('seller');
      const mismatch = challengeConfigMismatch(challenge, config, payTo);
      if (mismatch) {
        return respond(c, 400, {
          success: false,
          code: 'X402_CHALLENGE_MISMATCH',
          error: mismatch,
          details: { nonce },
        });
      }

      const from = chain.publicKey('buyer');
      const result = await chain.transferToken('buyer', challenge.payTo, BigInt(challenge.amount));
      const explorerUrl = `${config.explorerBase.replace(/\/+$/, '')}/tx/${result.hash}`;
      return respond(c, 200, {
        success: true,
        payment: {
          scheme: 'exact',
          network: x402Network(config),
          txHash: result.hash,
          from,
          nonce,
        },
        txHash: result.hash,
        ledger: result.ledger,
        from,
        nonce,
        explorerUrl,
      });
    } catch (err) {
      return errorResponse(c, err);
    }
  });

  return router;
}
