#!/usr/bin/env node
// TrustLayer local CI runner (`npm run ci`).
//
// Runs the same checks as .github/workflows/ci.yml:
//   1. backend typecheck + tests
//   2. agents typecheck + tests
//   3. frontend typecheck + build (npm run build:web)
//   4. contract tests (node scripts/contracts.mjs test)
//      -> skipped with a clear notice ONLY when no cargo toolchain exists at all;
//         a failing cargo test always fails CI.
// Prints a summary table with pass/fail and durations and exits non-zero if
// any step fails.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { findToolchain, REPO_ROOT } from './contracts.mjs';

const IS_WIN = process.platform === 'win32';

// Resolve npm's JS entry point so we can spawn it directly with Node without
// shell: true (avoids Node 24 DEP0190 and Windows .cmd spawn quirks).
function findNpmCli() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'libexec', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

const npmCli = findNpmCli();

function npmStep(name, args) {
  if (npmCli) {
    return { name, command: process.execPath, args: [npmCli, ...args], shell: false };
  }
  return {
    name,
    command: IS_WIN ? 'npm.cmd' : 'npm',
    args,
    shell: true,
    shellString: [IS_WIN ? 'npm.cmd' : 'npm', ...args].join(' '),
  };
}

function runStep(command, args, options = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd: options.cwd || REPO_ROOT,
        env: process.env,
        stdio: 'inherit',
        shell: options.shell ?? false,
        windowsHide: true,
      });
    } catch (error) {
      console.error(`failed to start ${command}: ${error.message}`);
      resolve({ code: 127, durationMs: Date.now() - started });
      return;
    }
    child.on('error', (error) => {
      console.error(`failed to start ${command}: ${error.message}`);
      resolve({ code: 127, durationMs: Date.now() - started });
    });
    child.on('close', (code, signal) => {
      if (code === null && signal) {
        console.error(`process terminated by signal ${signal}`);
      }
      resolve({ code: code ?? 1, durationMs: Date.now() - started });
    });
  });
}

function formatDuration(ms) {
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  return `${minutes}m ${seconds.toFixed(1)}s`;
}

function printTable(rows, totalMs) {
  const headers = ['Step', 'Status', 'Duration'];
  const widths = [
    Math.max(headers[0].length, ...rows.map((r) => r.name.length)),
    Math.max(headers[1].length, ...rows.map((r) => r.status.length)),
    Math.max(headers[2].length, ...rows.map((r) => formatDuration(r.durationMs).length)),
  ];
  const line = (a, b, c) =>
    `| ${a.padEnd(widths[0])} | ${b.padEnd(widths[1])} | ${c.padEnd(widths[2])} |`;
  const sep = `| ${'-'.repeat(widths[0])} | ${'-'.repeat(widths[1])} | ${'-'.repeat(widths[2])} |`;
  console.log('');
  console.log('================ CI SUMMARY ================');
  console.log(line(headers[0], headers[1], headers[2]));
  console.log(sep);
  for (const row of rows) {
    console.log(line(row.name, row.status, formatDuration(row.durationMs)));
  }
  console.log(sep);
  console.log(`Total: ${formatDuration(totalMs)}`);
}

async function main() {
  const totalStart = Date.now();
  const rows = [];
  const contractToolchain = findToolchain();

  const steps = [
    npmStep('backend: typecheck', ['run', 'typecheck', '--workspace', 'backend']),
    npmStep('backend: tests', ['run', 'test:api']),
    npmStep('agents: typecheck', ['run', 'typecheck', '--workspace', 'agents']),
    npmStep('agents: tests', ['run', 'test:agents']),
    npmStep('frontend: typecheck', ['run', 'typecheck', '--workspace', 'frontend']),
    npmStep('frontend: build', ['run', 'build:web']),
    {
      name: 'contracts: tests',
      command: process.execPath,
      args: [path.join('scripts', 'contracts.mjs'), 'test'],
      shell: false,
      skip: !contractToolchain,
      skipReason:
        'no cargo toolchain found (checked repo-local .toolchain, system rustup toolchains, and PATH); install Rust to run contract tests',
    },
  ];

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    console.log('');
    console.log(`===== [${i + 1}/${steps.length}] ${step.name} =====`);
    if (step.skip) {
      console.log(`SKIPPED ${step.name}: ${step.skipReason}`);
      rows.push({ name: step.name, status: 'SKIP', durationMs: 0 });
      continue;
    }
    const display = step.shellString || [step.command, ...step.args]
      .map((part) => (/\s/.test(part) ? `"${part}"` : part))
      .join(' ');
    console.log(`$ ${display}`);
    const result = step.shellString
      ? await runStep(step.shellString, [], { shell: true })
      : await runStep(step.command, step.args, { shell: step.shell });
    const status = result.code === 0 ? 'PASS' : 'FAIL';
    rows.push({ name: step.name, status, durationMs: result.durationMs });
    console.log(`--- ${step.name}: ${status} (${formatDuration(result.durationMs)}, exit ${result.code})`);
  }

  const totalMs = Date.now() - totalStart;
  printTable(rows, totalMs);

  const failed = rows.filter((r) => r.status === 'FAIL');
  const skipped = rows.filter((r) => r.status === 'SKIP');
  if (skipped.length > 0) {
    console.log('');
    for (const row of skipped) {
      console.log(`NOTICE: skipped "${row.name}" (${steps.find((s) => s.name === row.name).skipReason})`);
    }
  }
  if (failed.length > 0) {
    console.log('');
    console.log(`CI FAILED: ${failed.length} step(s) failed: ${failed.map((r) => r.name).join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log('');
    console.log('CI PASSED');
    process.exitCode = 0;
  }
}

main().catch((error) => {
  console.error('ci runner unexpected error:', error);
  process.exitCode = 1;
});
