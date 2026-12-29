# TrustLayer

**Verified delivery. Escrowed USDC. Spend guardrails. Receipts.**

TrustLayer is a trust layer for AI-agent commerce on Stellar Soroban (testnet): a trustless escrow that pays a seller only when the buyer approves (or a challenge window elapses), an on-chain spend policy contract for per-transaction and daily budgets plus seller allowlists and a pause switch, and a backend receipts ledger that records every lifecycle step with its transaction hash, hashes the canonical delivery receipt, verifies the seller's ed25519 signature, indexes on-chain events, and exports RFC 4180 CSV. This repository is a working backend + smart-contract prototype: the contracts are deployed and exercised on Stellar testnet, the TypeScript API drives real testnet transactions and serves receipts/CSV, and the test suite covers the backend logic. It is not a finished product yet — see [What is real vs roadmap](#what-is-real-vs-roadmap) and [Honest limitations](#honest-limitations).

## Architecture

```
                      +------------------------------------------+
                      |  Frontend (Vite + React + TS)            |
                      |  SCAFFOLD ONLY - no working UI pages yet |
                      +-------------------+----------------------+
                                          | REST /api (planned)
                      +-------------------v----------------------+
                      |  Backend (Node >= 24, TypeScript)        |
                      |  backend/src:                            |
                      |   config.ts         env + manifest load  |
                      |   chain.ts          Soroban RPC client   |
                      |   routes/jobs.ts    job lifecycle,       |
                      |                     receipts, CSV        |
                      |   routes/policies.ts policy API          |
                      |                     /api/policies +       |
                      |                     dry-run simulator    |
                      |   indexer.ts        event poller with    |
                      |                     persisted cursor     |
                      |   receipts.ts       canonical JSON,      |
                      |                     sha256, ed25519     |
                      |   csv.ts            RFC 4180 CSV         |
                      |   db.ts             node:sqlite store    |
                      |   server.ts         Hono app + wiring    |
                      +-------------------+----------------------+
                                          | Soroban RPC (testnet)
                      +-------------------v----------------------+
                      |  Stellar Testnet (Soroban)               |
                      |   escrow contract   (Rust)               |
                      |   policy contract   (Rust)               |
                      |   Test USDC (TUSD)  SAC demo token       |
                      +------------------------------------------+
```

**Repository layout**

- `contracts/` — Rust/Soroban contracts: `escrow`, `policy`, `token` (Test USDC `TUSD` SAC demo token), shared logic crate, and unit tests.
- `backend/src/` — TypeScript backend using Hono + `node:sqlite` + zod:
  - `config.ts` — loads `deployments/testnet.json`, the committed testnet demo keys, and environment overrides (`PORT`, `TRUSTLAYER_DB`, `ASSET_MODE`, `DEPLOYMENTS_FILE`, `DEMO_KEYS_FILE`, etc.).
  - `chain.ts` — Stellar/Soroban RPC client and contract invocation helpers.
  - `routes/jobs.ts` — job CRUD, lifecycle routes (fund, deliver, approve, auto-release, dispute, resolve, cancel, expire), timeline, receipts, and CSV export.
  - `policy.ts` — policy parsing/validation, JSON-safe policy serializer, and pure dry-run simulator with rolling 24h spend projection and policy reason codes.
  - `routes/policies.ts` — factory router mounted at `/api/policies`: GET/PUT policy, pause/unpause, allowlist add/revoke, and `POST /api/policies/simulate` (live on-chain `check_spend` dry-run via RPC). The jobs fund route preflights the same on-chain check before submitting a fund tx.
  - `indexer.ts` — polls Soroban RPC events for the escrow/policy contracts, deduplicates them, and persists the cursor in SQLite so restarts resume where they left off.
  - `receipts.ts` — canonical receipt JSON, sha256 hashing, ed25519 signing/verification, receipt ledger row builders.
  - `csv.ts` — RFC 4180 CSV escaping/parsing/export.
  - `db.ts` — SQLite schema and store (jobs, receipts, job events, meta/cursor, deliverables).
  - `domain.ts`, `errors.ts`, `server.ts` — shared helpers/errors and Hono server wiring.
- `backend/config/demo-keys.testnet.json` — committed testnet-only throwaway keypairs matching the accounts in `deployments/testnet.json`. Never use these for real funds.
- `backend/test/` — 75 backend tests (`config.test.ts`, `receipts.test.ts`, `p3t3.test.ts`, `p3t4.test.ts`).
- `scripts/deploy.ts` — contract deploy script.
- `deployments/testnet.json` — real testnet deployment manifest (contract IDs, deploy/init tx hashes, accounts, smoke tx hashes).
- `docs/EVIDENCE.md` — evidence for P3-T3 and P3-T4 (testnet HTTP API lifecycle and policy proofs, indexer, receipts, CSV, restart persistence).
- `SUBMISSION.md` — hackathon submission summary and status.

**Explicitly not built yet**

- `frontend/` is a Vite + React + Tailwind scaffold only (`App.tsx` renders the text "TrustLayer Judge Mode"). There are no working UI pages, no API client, no Judge Mode UI, no receipts/verify/policy pages.
- `agents/` is empty (only `package.json`; no buyer/seller/x402 agent CLIs).
- x402 is a placeholder/stub: `GET /api/x402/data` and `GET /api/x402/challenge` just return a challenge JSON object; there is no paywall, payment verification, or x402 receipt flow.
- Seed script, smoke-e2e script, `npm run judge`, and Judge Mode are roadmap items (P3-T5 onward); the `package.json` script entries that point at `scripts/seed.ts`, `scripts/smoke-e2e.ts`, `scripts/judge.mjs`, `scripts/ci.mjs`, `scripts/contracts.mjs` are not implemented yet.
- No hosted deployment; run locally per [How to run](#how-to-run).

## Testnet deployments (real)

Network: Stellar testnet (`Test SDF Network ; September 2015`, RPC `https://soroban-testnet.stellar.org`). These are real testnet deployments; no real funds and testnet-only keys. Manifest: `deployments/testnet.json`.

| Contract | Contract ID | Deploy tx | Init tx |
| --- | --- | --- | --- |
| policy | `CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5` | `c474a2332671cca104294ca15bcbdd0e773b2aa9f72bf81d81dac976c3de77ae` | `29d8c4293a951818fb9caf800a1682ff5f9d3d8c659f0bd75ce8f40d92eaf704` |
| escrow | `CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML` | `40a9221fd48d1c82b457c5dc34acd788af5681327083f7eeb6a04fc655097015` | `01dbe82bc25282884a4b43cd2c09ed945584b0a1450586f4ea4062433c424daf` |
| token: Test USDC (TUSD) | `CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC` | `dfe862ceccb9963b1ebb13212214eb1d5b3f964df2b89bfe1adcd7705d7a476f` | `9c1dee61e9d3ead1599f0bc1b3dc32a0eff3e9c4fb08bc89841eca4509d80d42` |

Explorer links (Stellar Expert, testnet):

- Policy contract: https://stellar.expert/explorer/testnet/contract/CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5
  - deploy: https://stellar.expert/explorer/testnet/tx/c474a2332671cca104294ca15bcbdd0e773b2aa9f72bf81d81dac976c3de77ae
  - init: https://stellar.expert/explorer/testnet/tx/29d8c4293a951818fb9caf800a1682ff5f9d3d8c659f0bd75ce8f40d92eaf704
- Escrow contract: https://stellar.expert/explorer/testnet/contract/CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML
  - deploy: https://stellar.expert/explorer/testnet/tx/40a9221fd48d1c82b457c5dc34acd788af5681327083f7eeb6a04fc655097015
  - init: https://stellar.expert/explorer/testnet/tx/01dbe82bc25282884a4b43cd2c09ed945584b0a1450586f4ea4062433c424daf
- Test USDC (TUSD) token contract: https://stellar.expert/explorer/testnet/contract/CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC
  - deploy: https://stellar.expert/explorer/testnet/tx/dfe862ceccb9963b1ebb13212214eb1d5b3f964df2b89bfe1adcd7705d7a476f
  - init: https://stellar.expert/explorer/testnet/tx/9c1dee61e9d3ead1599f0bc1b3dc32a0eff3e9c4fb08bc89841eca4509d80d42

"Test USDC (TUSD)" is a clearly labeled demo token (7 decimals, demo faucet mint), not official USDC.

## Live HTTP API lifecycle proof (P3-T3, testnet job 5)

A full job lifecycle was driven through the real HTTP API against Stellar testnet (isolated temp SQLite DB, port 8793): `POST /api/jobs` -> `POST /api/jobs/5/fund` -> `POST /api/jobs/5/deliver` -> `POST /api/jobs/5/approve`. All four transactions are confirmed `SUCCESS` on-chain, the job reached state `Released`, the indexer picked up all four on-chain events 0.51s after approve, and 4 receipt rows plus CSV export were served.

| Step | Tx hash | Ledger | Explorer |
| --- | --- | --- | --- |
| create | `c176f88a9ff26544d5d503aa204703efb3ab7a9788589937d3a3c8d191d45b65` | 6464192 | https://stellar.expert/explorer/testnet/tx/c176f88a9ff26544d5d503aa204703efb3ab7a9788589937d3a3c8d191d45b65 |
| fund | `dbe64432bf7320c75f3840972af7c6232221307c7f8dfe1e798b335ef2925859` | 6464193 | https://stellar.expert/explorer/testnet/tx/dbe64432bf7320c75f3840972af7c6232221307c7f8dfe1e798b335ef2925859 |
| deliver | `112031e049fc0907fe1b06ee3d78a640b9f9774ae92374295fc6ccb7fa9b2bc3` | 6464194 | https://stellar.expert/explorer/testnet/tx/112031e049fc0907fe1b06ee3d78a640b9f9774ae92374295fc6ccb7fa9b2bc3 |
| approve | `06eb2aae5b280549043515605116f7072708d5cf47b27f71e8c1545ae3b6a465` | 6464195 | https://stellar.expert/explorer/testnet/tx/06eb2aae5b280549043515605116f7072708d5cf47b27f71e8c1545ae3b6a465 |

Full details (delivery/receipt hashes, seller signer, receipt rows, CSV header, restart cursor persistence) are in `docs/EVIDENCE.md`.

## How to run

Requirements: Node.js >= 24 (uses built-in `node:sqlite`).

```bash
npm install
npm run typecheck -w backend
npm run test -w backend
```

- `npm run typecheck -w backend` (or from `backend/`: `npx tsc -p tsconfig.json --noEmit`) — currently exits 0.
- `npm run test -w backend` (or from `backend/`: `npx tsx --test test/*.test.ts`) — currently 49 tests, 49 pass, 0 fail.

Start the API:

```bash
npm run dev:api
```

or from `backend/`:

```bash
npx tsx src/server.ts
```

Defaults: host `127.0.0.1`, port `8787` (override with `PORT`). The SQLite DB defaults to `backend/data/trustlayer.db`; use `TRUSTLAYER_DB` to point at an isolated DB file (relative paths resolve against the repo root). The server logs the escrow/policy IDs on boot and starts the event indexer (5s poll interval) when a live deployment is configured.

> The committed `backend/config/demo-keys.testnet.json` contains testnet-only throwaway keys matching `deployments/testnet.json` (buyer, seller, arbiter, deployer/owner). Never use them for real funds or on mainnet. Override per-role secrets with `BUYER_SECRET`, `SELLER_SECRET`, `ARBITER_SECRET`, `OWNER_SECRET`, `DEPLOYER_SECRET` if needed.

## Current API endpoints

These are the routes that actually exist in `backend/src/server.ts`, `backend/src/routes/jobs.ts`, and `backend/src/routes/policies.ts`.

Health and metadata:

- `GET /api/health` — status, network, asset mode, escrow/policy/token IDs, live-deployment flag, ephemeral signer roles, persisted `indexerCursor`.
- `GET /api/` — minimal status (network, escrowId, policyId, token).

Jobs (`/api/jobs`):

- `POST /api/jobs` — create a job on-chain and in SQLite. Body: `amount` (required, integer base units), optional `spec` or `specHash`, `buyer`, `seller`, `arbiter`, `token`, `deadline`, `challengeWindow`.
- `GET /api/jobs` — list stored jobs.
- `GET /api/jobs/:id` — get one job.
- `POST /api/jobs/:id/fund` — fund the escrow on-chain.
- `POST /api/jobs/:id/deliver` — deliver with `payload` (server hashes it and returns a seller-signed ed25519 receipt) or explicit `deliveryHash` + `receiptHash` (32-byte hex each).
- `POST /api/jobs/:id/approve` — approve delivery, releasing funds to seller.
- `POST /api/jobs/:id/auto-release` — release after the challenge window.
- `POST /api/jobs/:id/dispute` — dispute with `reason` or `reasonHash`.
- `POST /api/jobs/:id/resolve` — arbiter resolves with `buyerRefundBps` (integer 0..10000).
- `POST /api/jobs/:id/cancel` — cancel an unfunded job.
- `POST /api/jobs/:id/expire` — refund buyer after deadline.
- `GET /api/jobs/:id/timeline` — indexed on-chain events for the job.
- `GET /api/jobs/:id/receipts` — receipt ledger rows for the job.
- `GET /api/jobs/:id/receipts.csv` — RFC 4180 CSV export for the job (`text/csv; charset=utf-8`).

Receipts ledger:

- `GET /api/receipts?kind=escrow|x402` — all receipt rows, optionally filtered by kind.
- `GET /api/receipts.csv?kind=escrow|x402` — RFC 4180 CSV export of all receipts.

Policies (mounted at `/api/policies`):

- `GET /api/policies/:agent` — read the on-chain policy for an agent (404 `NO_POLICY` if none).
- `PUT /api/policies/:agent` — create/update policy (`token`, `perTxCap`, `dailyCap`, `allowlistOnly`); owner defaults to the server-held owner key; returns tx `hash` + `ledger`.
- `POST /api/policies/:agent/pause` — pause/unpause (`{ "paused": true|false }`, defaults to `true`); returns tx `hash` + `ledger`.
- `POST /api/policies/:agent/allowlist` — allow/revoke a seller (`{ "seller": "G...", "allowed": true|false }`, defaults to `true`); returns tx `hash` + `ledger`.
- `POST /api/policies/simulate` — dry-run `check_spend` on-chain via RPC with `{ "agent", "seller", "amount" }`; returns `allowed`, `code`, `name`, `reason`, projected daily spend/remaining cap, allowlist/pause flags and ledger context.
- The jobs fund route runs the same on-chain `check_spend` preflight before submitting a fund tx; policy rejection returns HTTP 422 `POLICY_REJECTED` with decoded `policyCode`/`policyError` and never submits a fund tx.

x402 (placeholder/stub only):

- `GET /api/x402/data` and `GET /api/x402/challenge` — return a challenge JSON object only (nonce, resource, amount, asset, network, expiresAt). No payment verification or paywall exists yet.

Unmatched routes return 404.

## What is real vs roadmap

Real and verified now:

- Rust/Soroban contracts (escrow, policy, TUSD demo token) with unit tests (29 escrow + 17 policy on the Rust side) and real testnet deployments (IDs and tx hashes above).
- Testnet on-chain smoke of a full job lifecycle to `Released` (recorded in `deployments/testnet.json` and `SUBMISSION.md`).
- TypeScript backend: config loading, Soroban RPC chain client, job lifecycle routes, receipts ledger, ed25519 seller-signed delivery receipts, CSV export, event indexer with dedupe and persisted cursor, SQLite store.
- 75/75 backend tests passing and backend typecheck clean.
- Real testnet HTTP API lifecycle proof for job 5 (4 SUCCESS txs, indexer picked up events in 0.51s, 4 receipts + CSV, cursor persisted across restart).
- Real testnet policy proof (P3-T4): policy set/allowlist/pause/unpause txs confirmed SUCCESS, simulator returns decoded codes (0, 2, 4, 5), and a paused policy blocks `POST /api/jobs/6/fund` with 422 `POLICY_REJECTED` (no tx) until unpaused; see `docs/EVIDENCE.md`.

Roadmap / not done:

- P3-T5 — x402 paid-API flow (currently stub).
- P3-T6 — agent CLIs (buyer/seller/x402) — `agents/` is empty.
- P3-T7 — seed script and end-to-end smoke script.
- P4 — frontend UI / Judge Mode (scaffold only).
- P6 — CI and docs polish.
- P8 — Judge runbook.
- On-chain policy link (`set_policy_contract`) is not yet stored on the escrow contract; planned via the TS SDK in P3.

## Honest limitations

- Escrow v0.2 `fund()` policy hook is a stub: the on-chain `policy_contract` link is not set yet (the CLI tx confirmed but stored `None`; DECISIONS D-016), so on-chain policy enforcement at funding time is not active. Policy enforcement is a backend preflight that calls the real on-chain `check_spend` view before submitting `fund` (fail-closed at the API boundary, but there is a TOCTOU window between preflight and `fund`; a contract upgrade is the roadmap fix).
- Policy mutation endpoints (`PUT /api/policies/:agent`, pause, allowlist) sign with the server-held testnet owner key and are not authenticated/admin-gated; do not expose this demo API publicly.
- Policy mutations and fund preflight rely on the server-held owner/buyer keys in the committed testnet-only demo key file.
- No hosted deployment; the API runs locally only.
- No working UI yet (frontend is a scaffold).
- No demo video yet.
- x402 is only a placeholder endpoint; there is no real paywall, payment verification, or x402 receipt issuance.
- This is testnet only. The committed demo keys and TUSD token are throwaway and must never be used with real funds.

See `docs/EVIDENCE.md` for the P3-T3 proof and `SUBMISSION.md` for the submission status and judging notes.
