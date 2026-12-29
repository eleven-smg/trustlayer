import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deliveryPayloadFor,
  escrowDeliverReceiptId,
  isTerminalJobState,
  resolveApiBase,
} from '../src/common.js';
import { loadConfig } from '../../backend/src/config.js';

test('delivery payload is deterministic and names the job', () => {
  assert.equal(deliveryPayloadFor(42), 'TrustLayer delivery job 42');
  assert.notEqual(deliveryPayloadFor(1), deliveryPayloadFor(2));
});

test('deliver receipt id matches the backend ledger row format', () => {
  assert.equal(escrowDeliverReceiptId(7), 'escrow:7:deliver');
});

test('terminal job states are recognized', () => {
  assert.equal(isTerminalJobState('Released'), true);
  assert.equal(isTerminalJobState('Refunded'), true);
  assert.equal(isTerminalJobState('Resolved'), true);
  assert.equal(isTerminalJobState('Cancelled'), true);
  assert.equal(isTerminalJobState('Funded'), false);
  assert.equal(isTerminalJobState('Delivered'), false);
});

test('API base honors API_BASE and falls back to configured host/port', () => {
  const config = loadConfig();
  const previous = process.env.API_BASE;
  try {
    delete process.env.API_BASE;
    assert.equal(resolveApiBase(config), `http://${config.host}:${config.port}`);
    process.env.API_BASE = 'http://127.0.0.1:9999/';
    assert.equal(resolveApiBase(config), 'http://127.0.0.1:9999');
  } finally {
    if (previous === undefined) delete process.env.API_BASE;
    else process.env.API_BASE = previous;
  }
});
