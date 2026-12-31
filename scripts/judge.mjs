#!/usr/bin/env node
// TrustLayer judge convenience script (`npm run judge`).
//
// Default mode is read-only and safe: it verifies local prerequisites, checks
// whether the API is reachable, and prints the judge walkthrough with exact
// commands. It never sends transactions or mutates files.
//
// Live mode (`npm run judge -- --live`) requires a running API (npm run dev:api)
// and executes the seeded demo story: `npm run seed` followed by `npm run smoke`.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_BASE = (process.env.API_BASE || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const args = process.argv.slice(2);
const live = args.includes('--live');
const help = args.includes('--help') || args.includes('-h');

function line(text = '') {
  console.log(text);
}

function findNpmCli() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'libexec', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

function runNpmScript(script) {
  const npmCli = findNpmCli();
  line(`$ npm run ${script}`);
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, 'run', script], { cwd: REPO_ROOT, stdio: 'inherit' })
    : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', script], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        shell: true,
      });
  return result.status ?? 1;
}

async function fetchHealth() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${API_BASE}/api/health`, { signal: controller.signal });
    if (!res.ok) return { reachable: false, error: `HTTP ${res.status}` };
    const body = await res.json();
    return { reachable: true, body };
  } catch (error) {
    return { reachable: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

function checkPrerequisites() {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });

  const major = Number(process.versions.node.split('.')[0]);
  add('Node.js >= 24', major >= 24, `found v${process.versions.node}`);

  const requiredFiles = [
    'package.json',
    'backend/src/server.ts',
    'frontend/src/App.tsx',
    'deployments/testnet.json',
    'backend/config/demo-keys.testnet.json',
    'docs/FEATURE-GUIDE.md',
    'docs/tour/onboarding.html',
    'scripts/seed.ts',
    'scripts/smoke-e2e.ts',
  ];
  for (const rel of requiredFiles) {
    add(`file ${rel}`, existsSync(path.join(REPO_ROOT, rel)), existsSync(path.join(REPO_ROOT, rel)) ? 'present' : 'MISSING');
  }

  let deployment = null;
  try {
    deployment = JSON.parse(readFileSync(path.join(REPO_ROOT, 'deployments/testnet.json'), 'utf8'));
  } catch {
    deployment = null;
  }
  const contractIds = [
    deployment?.contracts?.escrow?.id,
    deployment?.contracts?.policy?.id,
    deployment?.contracts?.token?.id,
  ];
  add(
    'testnet contract IDs in deployments/testnet.json',
    contractIds.every((id) => typeof id === 'string' && /^C[A-Z2-7]{55}$/.test(id)),
    contractIds.map((id) => (typeof id === 'string' ? `${id.slice(0, 8)}...` : 'missing')).join(', '),
  );

  const depsInstalled =
    existsSync(path.join(REPO_ROOT, 'node_modules', 'tsx')) &&
    existsSync(path.join(REPO_ROOT, 'node_modules', 'hono')) &&
    existsSync(path.join(REPO_ROOT, 'node_modules', 'vite'));
  add('workspace dependencies installed', depsInstalled, depsInstalled ? 'node_modules present' : 'run npm install');

  return checks;
}

function printWalkthrough() {
  line('');
  line('================ TrustLayer judge walkthrough ================');
  line('');
  line('1. Install dependencies (once):        npm install');
  line('2. Start the API (terminal 1):         npm run dev:api');
  line('   Default http://127.0.0.1:8787, SQLite backend/data/trustlayer.db');
  line('3. Start the web UI (terminal 2):      npm run dev:web');
  line('   Open the printed Vite URL (default http://127.0.0.1:5173).');
  line('4. Seed the demo story:                npm run seed');
  line('   Creates/advances [seed:good] -> Released and [seed:bad] -> Refunded.');
  line('5. Verify the seeded story on-chain:   npm run smoke');
  line('6. Optional CLI proofs (API running):  npm run agent:seller');
  line('                                       npm run agent:buyer');
  line('                                       npm run demo:x402');
  line('7. Guided UI checklist:                Dashboard (#/) -> Guided judge checklist');
  line('');
  line('Read-only walkthrough docs:');
  line('  docs/FEATURE-GUIDE.md      full feature inventory and known gaps');
  line('  docs/tour/onboarding.html  offline guided tour (double-click, no network)');
  line('  docs/ARCHITECTURE.md       architecture and API reference');
  line('  docs/EVIDENCE.md           verified testnet proofs and tx hashes');
  line('');
  line('Live mode (runs seed + smoke against the running API):');
  line('  npm run judge -- --live');
  line('');
}

async function main() {
  if (help) {
    line('Usage: npm run judge [-- --live]');
    line('');
    line('Default: read-only prerequisite check and judge walkthrough.');
    line('--live:  run `npm run seed` then `npm run smoke` against API_BASE.');
    line('');
    line(`API_BASE defaults to ${API_BASE}.`);
    return;
  }

  line('TrustLayer judge readiness check');
  line('');

  const checks = checkPrerequisites();
  let allOk = true;
  for (const check of checks) {
    const status = check.ok ? 'PASS' : 'FAIL';
    if (!check.ok) allOk = false;
    line(`[${status}] ${check.name}${check.detail ? ` - ${check.detail}` : ''}`);
  }

  const health = await fetchHealth();
  line('');
  if (health.reachable) {
    const h = health.body || {};
    line(`API: reachable at ${API_BASE}`);
    line(`     network=${h.network ?? '?'} assetMode=${h.assetMode ?? '?'} liveDeployment=${h.hasLiveDeployment ?? '?'}`);
    line(`     escrow=${h.escrowId ?? '?'} policy=${h.policyId ?? '?'}`);
    if (Array.isArray(h.ephemeralRoles) && h.ephemeralRoles.length > 0) {
      line(`     note: ephemeral keys in use for roles: ${h.ephemeralRoles.join(', ')}`);
    }
  } else {
    line(`API: not reachable at ${API_BASE} (${health.error})`);
    line('     Start it with: npm run dev:api');
  }

  printWalkthrough();

  if (!allOk) {
    line('Judge readiness: NOT READY (fix FAIL items above).');
    process.exitCode = 1;
    return;
  }

  if (!live) {
    line('Judge readiness: OK (read-only check). Use `npm run judge -- --live` to run seed + smoke.');
    return;
  }

  if (!health.reachable) {
    line('Cannot run --live: API is not reachable.');
    process.exitCode = 1;
    return;
  }

  line('Running live demo story (this submits real Stellar testnet transactions)...');
  const seedCode = runNpmScript('seed');
  if (seedCode !== 0) {
    line(`seed failed with exit code ${seedCode}`);
    process.exitCode = seedCode;
    return;
  }
  const smokeCode = runNpmScript('smoke');
  if (smokeCode !== 0) {
    line(`smoke failed with exit code ${smokeCode}`);
    process.exitCode = smokeCode;
    return;
  }
  line('Judge live run: PASS (seed + smoke exited 0).');
}

main().catch((error) => {
  console.error('judge script unexpected error:', error);
  process.exitCode = 1;
});
