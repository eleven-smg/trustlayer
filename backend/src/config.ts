import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';

export type SignerRole = 'buyer' | 'seller' | 'arbiter' | 'owner' | 'deployer';
export const SIGNER_ROLES: SignerRole[] = ['buyer', 'seller', 'arbiter', 'owner', 'deployer'];

export interface TokenInfo {
  /** "demo" = clearly labeled Test USDC (TUSD), "official" = official testnet USDC SAC */
  mode: 'demo' | 'official';
  code: string;
  name: string;
  issuer: string;
  contractId: string;
  decimals: number;
}

export interface DeploymentContract {
  id: string;
  wasmHash?: string;
  deployTx?: string;
  initTx?: string;
  deployedAtLedger?: number;
  deployedAt?: string;
}

export interface Deployment {
  network: string;
  networkPassphrase: string;
  rpcUrl: string;
  horizonUrl?: string;
  explorerBase: string;
  deployedAt?: string;
  deployer?: string;
  asset: TokenInfo;
  contracts: {
    escrow: DeploymentContract;
    policy: DeploymentContract;
  };
  accounts: Record<SignerRole, string> & { tokenIssuer?: string };
  smoke?: Record<string, unknown>;
}

export interface DemoKeysFile {
  warning?: string;
  network?: string;
  keys: Partial<Record<SignerRole, { publicKey: string; secret: string }>>;
}

export interface X402Config {
  /** price in base units */
  price: bigint;
  resource: string;
  description: string;
  challengeTtlSec: number;
}

export interface Config {
  repoRoot: string;
  port: number;
  host: string;
  dbPath: string;
  assetMode: 'demo' | 'official';
  network: string;
  networkPassphrase: string;
  rpcUrl: string;
  explorerBase: string;
  escrowId: string;
  policyId: string;
  token: TokenInfo;
  deployment: Deployment;
  hasLiveDeployment: boolean;
  signers: Record<SignerRole, Keypair>;
  /** roles whose key was generated ephemerally because no key file entry was found */
  ephemeralRoles: SignerRole[];
  /** true when demo keys are loaded from the committed testnet-only key file */
  usingCommittedDemoKeys: boolean;
  x402: X402Config;
  defaults: { challengeWindowSec: number; deadlineSec: number };
  frontendDist: string | null;
}

export const TESTNET = {
  network: 'testnet',
  networkPassphrase: 'Test SDF Network ; September 2015',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  explorerBase: 'https://stellar.expert/explorer/testnet',
  friendbotUrl: 'https://friendbot.stellar.org',
};

function repoRootFromModule(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // backend/src/config.ts or backend/dist/config.js -> repo root
  return path.resolve(here, '..', '..');
}

function placeholderDeployment(assetMode: 'demo' | 'official'): Deployment {
  return {
    ...TESTNET,
    asset:
      assetMode === 'official'
        ? {
            mode: 'official',
            code: 'USDC',
            name: 'USD Coin (official testnet)',
            issuer: '',
            contractId: '',
            decimals: 7,
          }
        : {
            mode: 'demo',
            code: 'TUSD',
            name: 'Test USDC (demo)',
            issuer: '',
            contractId: '',
            decimals: 7,
          },
    contracts: { escrow: { id: '' }, policy: { id: '' } },
    accounts: { buyer: '', seller: '', arbiter: '', owner: '', deployer: '' },
  };
}

function parseIntEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
}

/**
 * Load configuration from deployment manifest + demo key file + environment.
 * Pure with respect to the given `env` object (no module-level caching here).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const repoRoot = env.TRUSTLAYER_ROOT ? path.resolve(env.TRUSTLAYER_ROOT) : repoRootFromModule();
  const assetMode: 'demo' | 'official' = env.ASSET_MODE === 'official' ? 'official' : 'demo';

  const deploymentsFile = env.DEPLOYMENTS_FILE
    ? path.resolve(repoRoot, env.DEPLOYMENTS_FILE)
    : path.join(repoRoot, 'deployments', 'testnet.json');

  let deployment: Deployment | null = null;
  if (existsSync(deploymentsFile)) {
    try {
      deployment = JSON.parse(readFileSync(deploymentsFile, 'utf8')) as Deployment;
    } catch (err) {
      throw new Error(`Failed to parse deployments file ${deploymentsFile}: ${(err as Error).message}`);
    }
  }
  const base = deployment ?? placeholderDeployment(assetMode);

  // Official USDC override: env wins when ASSET_MODE=official.
  const token: TokenInfo =
    assetMode === 'official'
      ? {
          mode: 'official',
          code: 'USDC',
          name: 'USD Coin (official testnet)',
          issuer: env.USDC_ISSUER ?? base.asset.issuer ?? '',
          contractId: env.USDC_CONTRACT_ID ?? '',
          decimals: 7,
        }
      : { ...base.asset, mode: 'demo' };

  const keysFile = env.DEMO_KEYS_FILE
    ? path.resolve(repoRoot, env.DEMO_KEYS_FILE)
    : path.join(repoRoot, 'backend', 'config', 'demo-keys.testnet.json');
  let keys: DemoKeysFile['keys'] = {};
  let usingCommittedDemoKeys = false;
  if (existsSync(keysFile)) {
    const parsed = JSON.parse(readFileSync(keysFile, 'utf8')) as DemoKeysFile;
    keys = parsed.keys ?? {};
    usingCommittedDemoKeys = true;
  }

  const secretEnvByRole: Record<SignerRole, string | undefined> = {
    buyer: env.BUYER_SECRET,
    seller: env.SELLER_SECRET,
    arbiter: env.ARBITER_SECRET,
    owner: env.OWNER_SECRET,
    deployer: env.DEPLOYER_SECRET,
  };

  const signers = {} as Record<SignerRole, Keypair>;
  const ephemeralRoles: SignerRole[] = [];
  for (const role of SIGNER_ROLES) {
    const secret = secretEnvByRole[role] ?? keys[role]?.secret;
    if (secret) {
      const kp = Keypair.fromSecret(secret);
      if (keys[role]?.publicKey && keys[role]!.publicKey !== kp.publicKey()) {
        throw new Error(`Key file public key for ${role} does not match its secret.`);
      }
      signers[role] = kp;
    } else {
      signers[role] = Keypair.random();
      ephemeralRoles.push(role);
    }
  }

  const escrowId = env.ESCROW_ID ?? base.contracts?.escrow?.id ?? '';
  const policyId = env.POLICY_ID ?? base.contracts?.policy?.id ?? '';
  const hasLiveDeployment = Boolean(escrowId && policyId && token.contractId);

  const x402Price = BigInt(env.X402_PRICE ?? '500000'); // 0.05 TUSD (7 decimals)

  const frontendDistCandidate = path.join(repoRoot, 'frontend', 'dist');
  const frontendDist = existsSync(path.join(frontendDistCandidate, 'index.html')) ? frontendDistCandidate : null;

  return {
    repoRoot,
    port: parseIntEnv(env.PORT, 8787),
    host: env.HOST ?? '127.0.0.1',
    dbPath: env.TRUSTLAYER_DB ? path.resolve(repoRoot, env.TRUSTLAYER_DB) : path.join(repoRoot, 'backend', 'data', 'trustlayer.db'),
    assetMode,
    network: base.network ?? 'testnet',
    networkPassphrase: env.NETWORK_PASSPHRASE ?? base.networkPassphrase ?? TESTNET.networkPassphrase,
    rpcUrl: env.RPC_URL ?? base.rpcUrl ?? TESTNET.rpcUrl,
    explorerBase: base.explorerBase ?? TESTNET.explorerBase,
    escrowId,
    policyId,
    token,
    deployment: base,
    hasLiveDeployment,
    signers,
    ephemeralRoles,
    usingCommittedDemoKeys,
    x402: {
      price: x402Price,
      resource: env.X402_RESOURCE ?? '/api/x402/data',
      description: 'TrustLayer Premium Market Signal (demo data)',
      challengeTtlSec: parseIntEnv(env.X402_CHALLENGE_TTL, 600),
    },
    defaults: {
      challengeWindowSec: parseIntEnv(env.DEFAULT_CHALLENGE_WINDOW, 300),
      deadlineSec: parseIntEnv(env.DEFAULT_DEADLINE, 3600),
    },
    frontendDist,
  };
}

let cached: Config | null = null;
export function getConfig(): Config {
  if (!cached) cached = loadConfig();
  return cached;
}
export function resetConfigCache(): void {
  cached = null;
}

export function ensureDataDir(dbPath: string): void {
  if (dbPath === ':memory:') return;
  mkdirSync(path.dirname(dbPath), { recursive: true });
}
