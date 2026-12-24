import { describe, it, beforeEach, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { loadConfig } from '../src/config.js';
import path from 'node:path';

describe('Config loading', () => {
  beforeEach(() => {
    // resetConfigCache is not directly callable from test, but each test uses fresh loadConfig
  });

  it('defaults to demo mode when ASSET_MODE not set', () => {
    const config = loadConfig();
    assert.strictEqual(config.assetMode, 'demo');
  });

  it('uses official mode when ASSET_MODE=official', () => {
    const config = loadConfig({ ASSET_MODE: 'official' });
    assert.strictEqual(config.assetMode, 'official');
  });

  it('loads deployment data from testnet.json', () => {
    const config = loadConfig();
    assert.ok(config.escrowId, 'escrowId should be defined');
    assert.ok(config.policyId, 'policyId should be defined');
    assert.strictEqual(config.token.code, 'TUSD');
  });

  it('reads RPC URL from env or defaults to testnet', () => {
    const config = loadConfig({ RPC_URL: 'https://custom.rpc.test' });
    assert.strictEqual(config.rpcUrl, 'https://custom.rpc.test');
  });

  it('uses testnet passphrase by default', () => {
    const config = loadConfig();
    assert.strictEqual(config.networkPassphrase, 'Test SDF Network ; September 2015');
  });

  it('overrides network passphrase via env', () => {
    const config = loadConfig({ NETWORK_PASSPHRASE: 'Custom Network' });
    assert.strictEqual(config.networkPassphrase, 'Custom Network');
  });

  it('has correct token info in demo mode', () => {
    const config = loadConfig();
    assert.strictEqual(config.token.mode, 'demo');
    assert.strictEqual(config.token.code, 'TUSD');
    assert.strictEqual(config.token.name, 'Test USDC (TUSD)');
    assert.strictEqual(config.token.decimals, 7);
  });

  it('has correct contract ids from testnet deployments', () => {
    const config = loadConfig();
    assert.strictEqual(config.escrowId, 'CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML');
    assert.strictEqual(config.policyId, 'CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5');
  });

  it('ephemeral roles are generated as arrays when no secret provided', () => {
    const config = loadConfig({});
    assert.ok(Array.isArray(config.ephemeralRoles));
  });

  it('signers are present for all roles', () => {
    const config = loadConfig();
    const roles = ['buyer', 'seller', 'arbiter', 'owner', 'deployer'];
    for (const role of roles) {
      assert.ok(config.signers[role], `${role} signer should exist`);
    }
  });

  it('x402 config has default price of 500000', () => {
    const config = loadConfig();
    assert.strictEqual(config.x402.price, 500000n);
    assert.strictEqual(config.x402.resource, '/api/x402/data');
    assert.strictEqual(config.x402.description, 'TrustLayer Premium Market Signal (demo data)');
    assert.strictEqual(config.x402.challengeTtlSec, 600);
  });

  it('defaults challenge window to 300 and deadline to 3600', () => {
    const config = loadConfig();
    assert.strictEqual(config.defaults.challengeWindowSec, 300);
    assert.strictEqual(config.defaults.deadlineSec, 3600);
  });

  it('determines hasLiveDeployment when escrow, policy, and token are set', () => {
    const config = loadConfig();
    assert.strictEqual(config.hasLiveDeployment, true);
  });

  it('repo root resolves correctly', () => {
    const config = loadConfig();
    assert.ok(config.repoRoot, 'repoRoot should be defined');
    assert.strictEqual(typeof config.repoRoot, 'string');
  });

  it('db path defaults to trustlayer.db', () => {
    const config = loadConfig();
    assert.ok(config.dbPath, 'dbPath should be defined');
    assert.ok(config.dbPath.includes('trustlayer.db'), 'dbPath should contain trustlayer.db');
  });
});

describe('Config env overrides', () => {
  it('overrides port from env', () => {
    const config = loadConfig({ PORT: '3000' });
    assert.strictEqual(config.port, 3000);
  });

  it('overrides host from env', () => {
    const config = loadConfig({ HOST: '0.0.0.0' });
    assert.strictEqual(config.host, '0.0.0.0');
  });

  it('overrides X402 price from env', () => {
    const config = loadConfig({ X402_PRICE: '1000000' });
    assert.strictEqual(config.x402.price, 1000000n);
  });

  it('overrides X402 challenge TTL from env', () => {
    const config = loadConfig({ X402_CHALLENGE_TTL: '120' });
    assert.strictEqual(config.x402.challengeTtlSec, 120);
  });

  it('overrides deadline from env', () => {
    const config = loadConfig({ DEFAULT_DEADLINE: '7200' });
    assert.strictEqual(config.defaults.deadlineSec, 7200);
  });

  it('overrides challenge window from env', () => {
    const config = loadConfig({ DEFAULT_CHALLENGE_WINDOW: '600' });
    assert.strictEqual(config.defaults.challengeWindowSec, 600);
  });
});