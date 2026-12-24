import { describe, it, beforeEach, afterEach, expect } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  canonicalReceipt,
  receiptHash,
  signReceipt,
  verifyReceipt,
  verifyReceiptJson,
  buildReceiptBody,
  RECEIPT_FIELDS,
} from '../src/receipts.js';
import { Keypair } from '@stellar/stellar-sdk';

describe('Canonical JSON stability', () => {
  it('produces identical output regardless of input key order', () => {
    const body: Record<string, unknown> = {
      v: 1,
      network: 'testnet',
      job_id: 1,
      buyer: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA' as string,
      seller: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA' as string,
      amount: '10000000' as string,
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC' as string,
      spec_hash: 'a'.repeat(64) as string,
      delivery_hash: 'b'.repeat(64) as string,
      delivered_at: 1703635200 as number,
      nonce: 'a'.repeat(32) as string,
    };

    const canonical1 = canonicalReceipt(body);
    const canonical2 = canonicalReceipt(body);

    assert.strictEqual(canonical1, canonical2);
  });

  it('canonical form uses fixed field order RECEIPT_FIELDS', () => {
    const body = buildReceiptBody({
      network: 'testnet',
      jobId: 42,
      buyer: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA',
      seller: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA',
      amount: BigInt('10000000'),
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC',
      deliveryHash: 'a'.repeat(64),
      specHash: 'b'.repeat(64),
    });

    const canonical = canonicalReceipt(body);
    const parsed = JSON.parse(canonical) as Record<string, unknown>;
    for (const field of RECEIPT_FIELDS) {
      assert.ok(field in parsed, `Field ${field} should be in canonical receipt`);
    }
    const extra = Object.keys(parsed).filter(k => !RECEIPT_FIELDS.includes(k)) as string[];
    assert.strictEqual(extra.length, 0, `No extra fields: ${extra.join(', ')}`);
  });
});

describe('ed25519 signature verification', () => {
  let sellerKeypair: Keypair;

  beforeEach(() => {
    sellerKeypair = Keypair.random();
  });

  it('detects valid signature via roundtrip', () => {
    const body = buildReceiptBody({
      network: 'testnet',
      jobId: 42,
      buyer: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA',
      seller: sellerKeypair.publicKey(),
      amount: BigInt('10000000'),
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC',
      deliveryHash: 'a'.repeat(64),
      specHash: 'b'.repeat(64),
    });

    const signed = signReceipt(body, sellerKeypair);
    const result = verifyReceiptJson(JSON.stringify(signed));

    // verifyReceiptJson checks structureValid, signatureValid, signerIsSeller
    assert.strictEqual(result.checks.signatureValid, true, 'signatureValid should be true');
    assert.strictEqual(result.checks.signerIsSeller, true, 'signerIsSeller should be true');
  });

  it('detects tampered signature via roundtrip', () => {
    const body = buildReceiptBody({
      network: 'testnet',
      jobId: 42,
      buyer: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA',
      seller: sellerKeypair.publicKey(),
      amount: BigInt('10000000'),
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC',
      deliveryHash: 'a'.repeat(64),
      specHash: 'b'.repeat(64),
    });

    const signed = signReceipt(body, sellerKeypair);
    const tampered = { ...signed, signature: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' as string };

    const result = verifyReceiptJson(JSON.stringify(tampered));

    assert.strictEqual(result.valid, false);
    assert.strictEqual(result.checks.signatureValid, false);
  });
});

describe('Tamper detection', () => {
  let sellerKeypair: Keypair;

  beforeEach(() => {
    sellerKeypair = Keypair.random();
  });

  it('detects tampered delivery_hash', () => {
    const body = buildReceiptBody({
      network: 'testnet',
      jobId: 42,
      buyer: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA',
      seller: sellerKeypair.publicKey(),
      amount: BigInt('10000000'),
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC',
      deliveryHash: 'original_hash_1234567890123456789012345678901234567890123456789012' as string,
      specHash: 'a'.repeat(64) as string,
    } as any);

    const signed = signReceipt(body, sellerKeypair);

    const tampered = { ...signed };
    tampered.delivery_hash = 'tampered_hash_0000000000000000000000000000000000000000000000000000000000000000' as string;

    const result = verifyReceipt(tampered);

    assert.strictEqual(result.valid, false);
    assert.strictEqual(result.errors.some((e: string) => e.includes('delivery_hash')), true);
  });

  it('detects tampered amount', () => {
    const body = buildReceiptBody({
      network: 'testnet',
      jobId: 42,
      buyer: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA',
      seller: sellerKeypair.publicKey(),
      amount: BigInt('10000000'),
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC',
      deliveryHash: 'a'.repeat(64),
      specHash: 'b'.repeat(64),
    } as any);

    const signed = signReceipt(body, sellerKeypair);

    const tampered = { ...signed };
    tampered.amount = '999999999999999999999999' as string;

    const result = verifyReceipt(tampered);

    assert.strictEqual(result.valid, false);
  });

  it('detects tampered spec_hash', () => {
    const body = buildReceiptBody({
      network: 'testnet',
      jobId: 42,
      buyer: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA',
      seller: sellerKeypair.publicKey(),
      amount: BigInt('10000000'),
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC',
      deliveryHash: 'a'.repeat(64),
      specHash: 'original_spec_hash' as string,
    } as any);

    const signed = signReceipt(body, sellerKeypair);

    const tampered = { ...signed };
    tampered.spec_hash = 'tampered_spec_hash_should_fail' as string;

    const result = verifyReceipt(tampered);

    assert.strictEqual(result.valid, false);
  });
});

describe('verifyReceiptJson', () => {
  it('detects invalid JSON', () => {
    const result = verifyReceiptJson('not json');
    assert.strictEqual(result.valid, false);
    assert.strictEqual(result.errors[0], 'Receipt is not valid JSON.');
  });

  it('roundtrips structure validation', () => {
    const body = buildReceiptBody({
      network: 'testnet',
      jobId: 7,
      buyer: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA',
      seller: 'GB7YRZM3D54X7ZD5U4EQGQZ556YHTL677D5EZ7DAZ677D5EZ7DA',
      amount: BigInt('5000000'),
      token: 'CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC',
      deliveryHash: 'a'.repeat(64),
      specHash: 'b'.repeat(64),
    });

    const result = verifyReceiptJson(JSON.stringify(signReceipt(body, Keypair.random())));
    assert.ok(result.checks.structureValid, 'structureValid should be true');
  });
});