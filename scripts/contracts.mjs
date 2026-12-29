#!/usr/bin/env node
// TrustLayer contract toolchain CLI.
//
// Root package.json wires:
//   npm run test:contracts  -> node scripts/contracts.mjs test
//   npm run build:contracts -> node scripts/contracts.mjs build
//
// Why this exists (see DECISIONS.md D-013 and scripts/build-wasm.ps1):
// - Contract crates are rlib-only on the host so `cargo test` links on MinGW.
// - Wasm artifacts therefore cannot be produced by `stellar contract build`
//   (it skips crates without cdylib); we invoke
//   `cargo rustc --crate-type=cdylib --target=wasm32v1-none --release`
//   directly and optionally run `stellar contract optimize`.
// - On this machine the repo-local toolchain directory (.toolchain/rustup) may
//   be incomplete; we use it when it actually has a cargo executable, and
//   otherwise fall back to the system rustup/cargo toolchain and say so.

import { spawn } from 'node:child_process';
import {
  closeSync,
  existsSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  statSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '..');
const CONTRACTS_DIR = path.join(REPO_ROOT, 'contracts');
const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';

const WASM_TARGET = 'wasm32v1-none';
const WASM_CRATES = [
  { name: 'escrow', package: 'trustlayer-escrow', artifact: 'trustlayer_escrow.wasm' },
  { name: 'policy', package: 'trustlayer-policy', artifact: 'trustlayer_policy.wasm' },
];
const TEST_PACKAGES = ['trustlayer-escrow', 'trustlayer-policy'];

function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function findOnPath(name) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';') : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

function toolchainCandidates(rustupHome) {
  const tcRoot = path.join(rustupHome, 'toolchains');
  if (!existsSync(tcRoot)) return [];
  let names;
  try {
    names = readdirSync(tcRoot);
  } catch {
    return [];
  }
  const available = names.filter((name) =>
    isFile(path.join(tcRoot, name, 'bin', 'cargo' + EXE)),
  );
  if (available.length === 0) return [];

  const preferred = [];
  const push = (name) => {
    if (name && available.includes(name) && !preferred.includes(name)) preferred.push(name);
  };

  if (process.env.RUSTUP_TOOLCHAIN) push(process.env.RUSTUP_TOOLCHAIN);
  if (IS_WIN) {
    push('stable-x86_64-pc-windows-gnu');
    push('stable-x86_64-pc-windows-msvc');
  } else {
    push(`stable-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-unknown-linux-gnu`);
  }
  for (const name of available) {
    if (name.startsWith('stable')) push(name);
  }
  for (const name of available) push(name);

  return preferred.map((name) => {
    const binDir = path.join(tcRoot, name, 'bin');
    const cargo = path.join(binDir, 'cargo' + EXE);
    const rustc = path.join(binDir, 'rustc' + EXE);
    return { name, cargo, rustc: isFile(rustc) ? rustc : null };
  });
}

function fromToolchainDir(candidate, source, rustupHome, cargoHome) {
  const env = {};
  if (rustupHome) env.RUSTUP_HOME = rustupHome;
  if (cargoHome) env.CARGO_HOME = cargoHome;
  if (candidate.rustc) env.RUSTC = candidate.rustc;
  return {
    source,
    label: `${source} toolchain ${candidate.name}`,
    cargo: candidate.cargo,
    cargoHome: cargoHome || process.env.CARGO_HOME || path.join(os.homedir(), '.cargo'),
    env,
  };
}

/**
 * Locate a cargo toolchain.
 * Preference: repo-local rustup/cargo home (if it really has cargo), then the
 * system rustup home / cargo home, then cargo on PATH.
 * Returns null only when no cargo executable can be found anywhere.
 */
export function findToolchain() {
  const notes = [];

  // 1. Repo-local toolchain homes.
  const localRustupHomes = [
    { rustup: path.join(REPO_ROOT, '.toolchain', 'rustup'), cargo: path.join(REPO_ROOT, '.toolchain', 'cargo') },
    { rustup: path.join(REPO_ROOT, '.rustup'), cargo: path.join(REPO_ROOT, '.cargo') },
    { rustup: path.join(CONTRACTS_DIR, '.rustup'), cargo: path.join(CONTRACTS_DIR, '.cargo') },
  ];
  for (const home of localRustupHomes) {
    const relRustup = path.relative(REPO_ROOT, home.rustup);
    if (existsSync(home.rustup)) {
      const candidates = toolchainCandidates(home.rustup);
      if (candidates.length > 0) {
        return {
          ...fromToolchainDir(candidates[0], 'repo-local', home.rustup, home.cargo),
          notes,
        };
      }
      notes.push(
        `repo-local ${relRustup} has no installed toolchains (missing toolchains/*/bin/cargo${EXE})`,
      );
    }
  }

  // Repo-local cargo shim (e.g. .cargo/bin/cargo.exe) if present.
  for (const cargoHome of [
    path.join(REPO_ROOT, '.toolchain', 'cargo'),
    path.join(REPO_ROOT, '.cargo'),
    path.join(CONTRACTS_DIR, '.cargo'),
  ]) {
    const shim = path.join(cargoHome, 'bin', 'cargo' + EXE);
    if (isFile(shim)) {
      const rustupHome = cargoHome.endsWith(path.join('.toolchain', 'cargo'))
        ? path.join(REPO_ROOT, '.toolchain', 'rustup')
        : cargoHome.replace(/[\\/]\.cargo$/, IS_WIN ? '\\.rustup' : '/.rustup');
      return {
        source: 'repo-local',
        label: `repo-local cargo shim ${path.relative(REPO_ROOT, shim)}`,
        cargo: shim,
        cargoHome,
        env: { CARGO_HOME: cargoHome, RUSTUP_HOME: rustupHome },
        notes,
      };
    }
  }

  if (notes.length > 0) {
    notes.push('falling back to system cargo/rustup');
  }

  // 2. System rustup home (respecting RUSTUP_HOME / CARGO_HOME).
  const sysRustup = process.env.RUSTUP_HOME || path.join(os.homedir(), '.rustup');
  const sysCargo = process.env.CARGO_HOME || path.join(os.homedir(), '.cargo');
  const sysCandidates = toolchainCandidates(sysRustup);
  if (sysCandidates.length > 0) {
    return {
      ...fromToolchainDir(sysCandidates[0], 'system', null, null),
      notes,
    };
  }

  // 3. System cargo shim or anything named cargo on PATH.
  const sysShim = path.join(sysCargo, 'bin', 'cargo' + EXE);
  if (isFile(sysShim)) {
    return {
      source: 'system',
      label: `system cargo shim ${sysShim}`,
      cargo: sysShim,
      cargoHome: sysCargo,
      env: { CARGO_HOME: sysCargo, RUSTUP_HOME: sysRustup },
      notes,
    };
  }
  const pathCargo = findOnPath('cargo');
  if (pathCargo) {
    return {
      source: 'path',
      label: `cargo on PATH (${pathCargo})`,
      cargo: pathCargo,
      cargoHome: sysCargo,
      env: {},
      notes,
    };
  }

  return null;
}

function runCommand(command, args, options = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    let output = '';
    let child;
    try {
      child = spawn(command, args, {
        cwd: options.cwd || REPO_ROOT,
        env: options.env || process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      const message = `failed to start ${command}: ${error.message}`;
      process.stderr.write(message + '\n');
      resolve({ code: 127, output: message, durationMs: Date.now() - started });
      return;
    }

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      output += text;
      process.stdout.write(text);
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      output += text;
      process.stderr.write(text);
    });
    child.on('error', (error) => {
      const message = `failed to start ${command}: ${error.message}\n`;
      output += message;
      process.stderr.write(message);
      resolve({ code: 127, output, durationMs: Date.now() - started });
    });
    child.on('close', (code, signal) => {
      if (code === null && signal) {
        const message = `\nprocess terminated by signal ${signal}\n`;
        output += message;
        process.stderr.write(message);
      }
      resolve({ code: code ?? 1, output, durationMs: Date.now() - started });
    });
  });
}

function toolchainEnv(tc) {
  return { ...process.env, ...tc.env };
}

function printToolchain(tc) {
  for (const note of tc.notes || []) {
    console.log(`[contracts] ${note}`);
  }
  console.log(`[contracts] toolchain: ${tc.label}`);
  console.log(`[contracts] cargo: ${tc.cargo}`);
  if (tc.env.RUSTC) console.log(`[contracts] rustc: ${tc.env.RUSTC}`);
}

function parseTestResults(output) {
  const lines = output.split(/\r?\n/);
  let currentCrate = 'unknown';
  const perCrate = {};
  const totals = { passed: 0, failed: 0, ignored: 0, suites: 0 };
  for (const line of lines) {
    const running = line.match(/^\s*Running\s+(?:unittests|tests)\b.*$/);
    if (running) {
      const crateMatch = line.match(/trustlayer[_-](escrow|policy|token|shared)/i);
      if (crateMatch) currentCrate = crateMatch[1].toLowerCase();
      continue;
    }
    if (/^\s*Doc-tests\b/.test(line)) {
      const docMatch = line.match(/trustlayer[_-](escrow|policy|token|shared)/i);
      currentCrate = docMatch ? `${docMatch[1].toLowerCase()} (doc)` : 'doc';
      continue;
    }
    const result = line.match(
      /^\s*test result:\s+(ok|FAILED)\.\s+(\d+) passed;\s+(\d+) failed;\s+(\d+) ignored;/,
    );
    if (result) {
      const [, status, passed, failed, ignored] = result;
      const entry = (perCrate[currentCrate] ||= { passed: 0, failed: 0, ignored: 0, suites: 0 });
      entry.passed += Number(passed);
      entry.failed += Number(failed);
      entry.ignored += Number(ignored);
      entry.suites += 1;
      totals.passed += Number(passed);
      totals.failed += Number(failed);
      totals.ignored += Number(ignored);
      totals.suites += 1;
      if (status === 'FAILED') entry.failed = Math.max(entry.failed, 1);
    }
  }
  return { perCrate, totals };
}

export async function runContractTests() {
  console.log('==> TrustLayer contract unit tests (escrow + policy)');
  const tc = findToolchain();
  if (!tc) {
    console.error(
      '[contracts] ERROR: no cargo toolchain found (checked repo-local .toolchain, ' +
        'system rustup toolchain dirs, and PATH). Install Rust or add cargo to PATH.',
    );
    return 127;
  }
  printToolchain(tc);

  const args = [
    'test',
    '--manifest-path',
    path.join('contracts', 'Cargo.toml'),
    '-p',
    TEST_PACKAGES[0],
    '-p',
    TEST_PACKAGES[1],
    '--locked',
  ];
  console.log(`[contracts] $ cargo ${args.join(' ')}`);
  const result = await runCommand(tc.cargo, args, {
    cwd: REPO_ROOT,
    env: toolchainEnv(tc),
  });
  const { perCrate, totals } = parseTestResults(result.output);
  const seconds = (result.durationMs / 1000).toFixed(1);

  console.log('');
  console.log('--- contract test summary ---');
  for (const [crate, entry] of Object.entries(perCrate)) {
    if (entry.passed === 0 && entry.failed === 0 && entry.ignored === 0) continue;
    console.log(
      `  ${crate}: ${entry.passed} passed, ${entry.failed} failed, ${entry.ignored} ignored`,
    );
  }
  console.log(
    `  TOTAL: ${totals.passed} passed, ${totals.failed} failed, ${totals.ignored} ignored ` +
      `(${totals.suites} suites, ${seconds}s, exit ${result.code})`,
  );

  if (result.code !== 0) {
    console.error(`[contracts] FAIL: cargo test exited with code ${result.code}`);
    return result.code || 1;
  }
  if (totals.failed > 0) {
    console.error(`[contracts] FAIL: ${totals.failed} contract test(s) failed`);
    return 1;
  }
  if (totals.passed === 0) {
    console.error('[contracts] FAIL: cargo test reported no executed tests');
    return 1;
  }
  console.log('[contracts] PASS: escrow + policy unit tests are green');
  return 0;
}

function findStellarCli() {
  return findOnPath('stellar');
}

function wasmMagicOk(file) {
  try {
    const fd = openSync(file, 'r');
    const buf = Buffer.alloc(4);
    const read = readSync(fd, buf, 0, 4, 0);
    closeSync(fd);
    return read === 4 && buf[0] === 0x00 && buf[1] === 0x61 && buf[2] === 0x73 && buf[3] === 0x6d;
  } catch {
    return false;
  }
}

export async function runContractBuild() {
  console.log('==> TrustLayer contract wasm build (escrow + policy)');
  const tc = findToolchain();
  if (!tc) {
    console.error(
      '[contracts] ERROR: no cargo toolchain found (checked repo-local .toolchain, ' +
        'system rustup toolchain dirs, and PATH). Install Rust or add cargo to PATH.',
    );
    return 127;
  }
  printToolchain(tc);

  const cargoHome = tc.cargoHome || process.env.CARGO_HOME || path.join(os.homedir(), '.cargo');
  const registrySrc = path.join(cargoHome, 'registry', 'src').replace(/\\/g, '/');
  const buildEnv = {
    ...toolchainEnv(tc),
    CARGO_BUILD_RUSTFLAGS: `--remap-path-prefix=${registrySrc}=`,
    SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2: '1',
    STELLAR_CLI_VERSION: '30.1.0',
  };

  const stellar = findStellarCli();
  if (stellar) {
    console.log(`[contracts] stellar CLI: ${stellar} (will optimize artifacts)`);
  } else {
    console.log(
      '[contracts] stellar CLI not found on PATH; skipping `stellar contract optimize` ' +
        '(raw wasm artifacts will still be built and verified)',
    );
  }

  for (const crate of WASM_CRATES) {
    console.log(`\n==> cargo rustc (cdylib, ${WASM_TARGET}, release): ${crate.package}`);
    const args = [
      'rustc',
      '--manifest-path',
      path.join('contracts', crate.name, 'Cargo.toml'),
      '--crate-type=cdylib',
      `--target=${WASM_TARGET}`,
      '--release',
      '--locked',
    ];
    console.log(`[contracts] $ cargo ${args.join(' ')}`);
    const result = await runCommand(tc.cargo, args, { cwd: REPO_ROOT, env: buildEnv });
    if (result.code !== 0) {
      console.error(`[contracts] FAIL: cargo rustc failed for ${crate.package} (exit ${result.code})`);
      if (/target.*not installed|can't find crate for `core`/i.test(result.output)) {
        console.error(
          `[contracts] HINT: install the wasm target with: rustup target add ${WASM_TARGET}`,
        );
      }
      return result.code || 1;
    }
  }

  const outDir = path.join(CONTRACTS_DIR, 'target', WASM_TARGET, 'release');
  const failures = [];
  const built = [];

  for (const crate of WASM_CRATES) {
    const raw = path.join(outDir, crate.artifact);
    const opt = path.join(outDir, crate.artifact.replace(/\.wasm$/, '.opt.wasm'));
    let optimized = false;

    if (stellar) {
      if (!existsSync(raw)) {
        failures.push(`${crate.artifact} missing before optimize`);
        continue;
      }
      console.log(`\n==> stellar contract optimize: ${crate.artifact.replace(/\.wasm$/, '')}`);
      const optResult = await runCommand(
        stellar,
        ['contract', 'optimize', '--wasm', raw, '--wasm-out', opt],
        { cwd: REPO_ROOT, env: buildEnv },
      );
      if (optResult.code !== 0) {
        failures.push(`stellar contract optimize failed for ${crate.artifact} (exit ${optResult.code})`);
        continue;
      }
      if (!existsSync(opt)) {
        failures.push(`optimized wasm not produced: ${path.relative(REPO_ROOT, opt)}`);
        continue;
      }
      renameSync(opt, raw);
      optimized = true;
    }

    if (!existsSync(raw)) {
      failures.push(`${crate.artifact} missing at ${path.relative(REPO_ROOT, raw)}`);
      continue;
    }
    const size = statSync(raw).size;
    const mtime = statSync(raw).mtime.toISOString();
    if (size < 1000) {
      failures.push(`${crate.artifact} suspiciously small (${size} bytes)`);
      continue;
    }
    if (!wasmMagicOk(raw)) {
      failures.push(`${crate.artifact} is not a valid wasm binary (bad magic bytes)`);
      continue;
    }
    built.push({ crate, raw, size, mtime, optimized });
  }

  console.log('\n--- contract wasm build summary ---');
  for (const item of built) {
    console.log(
      `  OK  ${item.crate.artifact}  ${item.size} bytes  ${item.optimized ? 'optimized' : 'unoptimized'}  ` +
        `${path.relative(REPO_ROOT, item.raw)}  (mtime ${item.mtime})`,
    );
  }
  if (failures.length > 0) {
    console.error('BUILD VERIFICATION FAILED:');
    for (const failure of failures) console.error(`  - ${failure}`);
    return 1;
  }
  if (built.length !== WASM_CRATES.length) {
    console.error(`[contracts] FAIL: expected ${WASM_CRATES.length} wasm artifacts, got ${built.length}`);
    return 1;
  }
  console.log('[contracts] PASS: wasm build pipeline OK');
  return 0;
}

function printUsage() {
  console.log('Usage: node scripts/contracts.mjs <test|build>');
  console.log('  test   Run escrow + policy Rust unit tests (cargo test)');
  console.log('  build  Build escrow + policy wasm artifacts (wasm32v1-none, release)');
}

async function main() {
  const command = process.argv[2];
  if (command === 'test') {
    process.exitCode = await runContractTests();
  } else if (command === 'build') {
    process.exitCode = await runContractBuild();
  } else if (command === '--help' || command === '-h' || command === 'help') {
    printUsage();
  } else {
    printUsage();
    process.exitCode = 2;
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isMain =
  invokedPath &&
  (invokedPath === __filename ||
    (IS_WIN && invokedPath.toLowerCase() === __filename.toLowerCase()));

if (isMain) {
  main().catch((error) => {
    console.error('[contracts] unexpected error:', error);
    process.exitCode = 1;
  });
}
