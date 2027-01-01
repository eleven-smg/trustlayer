# TrustLayer

**Verified delivery. Escrowed USDC. Spend guardrails. Receipts.**

TrustLayer is a trust layer for AI-agent commerce on Stellar Soroban (testnet): a trustless escrow that pays a seller only when the buyer approves (or a challenge window elapses), an on-chain spend policy contract for per-transaction and daily budgets plus seller allowlists and a pause switch, and a backend receipts ledger that records every lifecycle step with its transaction hash, hashes the canonical delivery receipt, verifies the seller's ed25519 signature, indexes on-chain events, and exports RFC 4180 CSV. This repository contains a working smart-contract prototype, backend, agent CLIs and web console: the contracts are deployed and exercised on Stellar testnet, the TypeScript API drives real testnet transactions and serves receipts/CSV, and the Vite/React UI exposes Dashboard, Jobs, Job detail, Policies, Receipts and Verify. It is a testnet demo, not a finished production product — see [What is real vs roadmap](#what-is-real-vs-roadmap) and [Production readiness](#production-readiness).

**Docs:** [Feature guide](docs/FEATURE-GUIDE.md) &middot; [offline guided tour](docs/tour/onboarding.html) (double-click) &middot; [judge runbook](docs/JUDGE_RUNBOOK.md) &middot; [demo video](docs/assets/trustlayer-demo.mp4) ([script](docs/DEMO_SCRIPT.md), 1:57) &middot; [architecture](docs/ARCHITECTURE.md) &middot; [QA report](docs/QA.md) &middot; [evidence](docs/EVIDENCE.md).

## Architecture

```
                      +------------------------------------------+
                      |  Frontend (Vite + React 19 + TS)         |
                      |  Dashboard, Jobs, Policies, Receipts,   |
                      |  Verify (hash-routed SPA)               |
                      +-------------------+----------------------+
                                          | REST /api (JSON, CSV)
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
- `frontend/` — Vite 7 + React 19 + TypeScript + Tailwind v4 SPA: Overview (guided judge checklist), Jobs list + create modal, Job detail with lifecycle actions, Policies + dry-run simulator, Receipts ledger + CSV, Verify verifier + x402 playground. Screenshots in `docs/screenshots/`.
- `backend/test/` — 115 backend tests (`config.test.ts`, `receipts.test.ts`, `p3t3.test.ts`, `p3t4.test.ts`, `x402.test.ts`).
- `agents/` — buyer, seller and x402 demo CLIs (`agents/src/`), plus 4 helper tests.
- `scripts/deploy.ts` — contract deploy script; `scripts/seed.ts` — idempotent demo seeder; `scripts/smoke-e2e.ts` — on-chain smoke assertions.
- `deployments/testnet.json` — real testnet deployment manifest (contract IDs, deploy/init tx hashes, accounts, smoke tx hashes).
- `docs/EVIDENCE.md` — evidence for P3-T3 through P3-T7 (testnet lifecycle, policy, x402, agents, seed/smoke proofs).
- `SUBMISSION.md` — hackathon submission summary and status.

**Live demo and production readiness**

- Public demo: https://hn73ln-ip-105-117-21-169-free.tunnelmole.net/ (temporary HTTPS tunnel to the local API + web app; returns HTTP 200). Full local run instructions are in [How to run](#how-to-run).
- Demo video: https://cdn.jsdelivr.net/gh/eleven-smg/trustlayer@main/demo-video.mp4 (HTTP 200, `video/mp4`, 6,273,428 bytes, 1:57); local copy at `docs/assets/trustlayer-demo.mp4` and script at `docs/DEMO_SCRIPT.md`.
- Escrow v0.2 `fund()` on-chain policy hook is not wired (`set_policy_contract` stored `None`); policy enforcement is a backend `check_spend` preflight with a TOCTOU window (see [Production readiness](#production-readiness)).
- Final judge runbook/tag (P8-T1) and fresh-clone acceptance (P6-T2) are complete in `QUEUE.json`; the demo video is published at the jsDelivr URL above.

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
- `npm run test -w backend` (or from `backend/`: `npx tsx --test test/*.test.ts`) — currently 115 tests, 115 pass, 0 fail (21 suites).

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
- `GET /api/jobs/:id/deliverable` — stored payload + signed receipt (404 `NO_DELIVERABLE` when none stored).
- `GET /api/jobs/:id/onchain` — live Soroban `get_job` snapshot.
- `POST /api/verify` — verify a delivery receipt against payload/hashes and live on-chain job state (returns granular checks).

Receipts ledger:

- `GET /api/receipts?kind=escrow|x402` — all receipt rows, optionally filtered by kind.
- `GET /api/receipts.csv?kind=escrow|x402` — RFC 4180 CSV export of all receipts.

Policies (mounted at `/api/policies`):

- `GET /api/policies/:agent` — read the on-chain policy for an agent (404 `NO_POLICY` if none).
- `PUT /api/policies/:agent` — create/update policy (`token`, `perTxCap`, `dailyCap`, `allowlistOnly`); owner defaults to the server-held owner key; returns tx `hash` + `ledger`.
- `POST /api/policies/:agent/pause` — pause/unpause (`{ "paused": true|false }`, defaults to `true`); returns tx `hash` + `ledger`.
- `POST /api/policies/:agent/allowlist` — allow/revoke a seller (`{ "seller": "G...", "allowed": true|false }`, defaults to `true`); returns tx `hash` + `ledger`.
- `POST /api/policies/simulate` — dry-run `check_spend` on-chain via RPC with `{ "agent", "seller", "amount" }`; returns `allowed`, `code`, `name`, `reason`, projected daily spend/remaining cap, allowlist/pause flags and ledger context.
- `GET /api/policies/:agent/allowlist` — local SQLite projection of allowlist changes recorded through this backend.
- The jobs fund route runs the same on-chain `check_spend` preflight before submitting a fund tx; policy rejection returns HTTP 422 `POLICY_REJECTED` with decoded `policyCode`/`policyError` and never submits a fund tx.

x402 paywall (mounted at `/api`):

- `GET /api/x402/data?symbol=BTC` (alias `GET /api/x402/challenge`) — without payment returns HTTP 402 with `PAYMENT-REQUIRED` base64 JSON challenge and `code: PAYMENT_REQUIRED`. With `X-PAYMENT` (base64 JSON `{ scheme, network, txHash, from, nonce }`) it verifies the real SEP-41 transfer tx on-chain, records the payment + receipt (`x402:<txHash>`), and returns 200 with demo data and `X-PAYMENT-RESPONSE` header. Replaying a used challenge returns 409 `X402_REPLAY`; wrong amount/recipient/function or failed tx returns 402 with a specific code.
- `POST /api/x402/demo-pay` — demo asset mode only: sends the configured buyer's real TUSD transfer for an existing unused challenge and returns the `X-PAYMENT` payment object (`403 DEMO_ONLY` in official mode).

Unmatched routes return 404.

## What is real vs roadmap

Real and verified now:

- Rust/Soroban contracts (escrow, policy, TUSD demo token) with unit tests (29 escrow + 17 policy on the Rust side) and real testnet deployments (IDs and tx hashes above).
- Testnet on-chain smoke of a full job lifecycle to `Released` (recorded in `deployments/testnet.json` and `SUBMISSION.md`).
- TypeScript backend: config loading, Soroban RPC chain client, job lifecycle routes, receipts ledger, ed25519 seller-signed delivery receipts, CSV export, event indexer with dedupe and persisted cursor, SQLite store.
- 115/115 backend tests passing and backend typecheck clean; 4/4 agents helper tests passing; frontend typecheck + production build pass; 46/46 contract tests passing; local `npm run ci` verified 7/7 steps on 2026-12-31 (see `docs/EVIDENCE.md` section 17).
- Real testnet HTTP API lifecycle proof for job 5 (4 SUCCESS txs, indexer picked up events in 0.51s, 4 receipts + CSV, cursor persisted across restart).
- Real testnet policy proof (P3-T4): policy set/allowlist/pause/unpause txs confirmed SUCCESS, simulator returns decoded codes (0, 2, 4, 5), and a paused policy blocks `POST /api/jobs/6/fund` with 422 `POLICY_REJECTED` (no tx) until unpaused; see `docs/EVIDENCE.md`.
- Real testnet x402 proof (P3-T5): 402 challenge -> real TUSD transfer -> 200 + signed receipt -> replay 409 (tx `3a1418cc...`); see `docs/EVIDENCE.md` section 9.
- Real testnet agent proof (P3-T6): `npm run agent:seller` + `npm run agent:buyer` drove job 13 to `Released` (4 SUCCESS txs), and `npm run demo:x402` performed a real transfer + 402->200->409 flow; see `docs/EVIDENCE.md` section 11.
- Real testnet seed/smoke proof (P3-T7): good job 8 `Released`, bad job 10 `Refunded`, second seed run idempotent, smoke 44/44 passed including on-chain assertions; see `docs/EVIDENCE.md` section 10.
- Frontend P4-T1..P4-T5: Vite + React + TypeScript + Tailwind v4 dark design system, sidebar/mobile nav, typed API client, toasts, demo-mode banner, Overview with guided judge checklist, Jobs list + create modal, Job detail with lifecycle actions and event log, Policies with cap edit/pause/allowlist + dry-run simulator, Receipts ledger + CSV, Verify delivery verifier + x402 playground, screenshots in `docs/screenshots/`; live testnet UI proofs in `docs/EVIDENCE.md` sections 13–16.
- P5-T1 end-to-end QA on a fresh DB (two seed/smoke runs on testnet, indexer lag, x402, receipts/CSV, verifier, error surfaces) and four input-validation fixes in `backend/src/routes/jobs.ts` with regression tests; report in `docs/QA.md`.
- P6-T1 hardening: GitHub Actions workflow, `npm run ci` local runner, `scripts/contracts.mjs`, architecture doc, and `npm run judge` readiness check (`scripts/judge.mjs`).

Roadmap / not done:

- P6-T2 fresh-clone verification and P8-T1 final judge verification pass / tag / runbook are complete in `QUEUE.json`. Local quickstart is verified in `docs/QA.md`; the public live demo and jsDelivr video are linked above.
- On-chain policy link and `record_spend` are not wired; policy enforcement remains a backend `check_spend` preflight with a TOCTOU window (see [Production readiness](#production-readiness)).

## Production readiness

- The escrow v0.2 `fund()` policy hook is not active: the on-chain `policy_contract` link is unset (DECISIONS D-016). Policy enforcement is a backend preflight that calls the real on-chain `check_spend` view before submitting `fund` (fail-closed at the API boundary, but there is a TOCTOU window between preflight and `fund`; a contract upgrade is the roadmap fix).
- This is testnet only. TUSD is a labeled faucet demo token (7 decimals), not official USDC; committed testnet-only demo keys in `backend/config/demo-keys.testnet.json` are throwaway and must never be used with real funds.
- Policy mutation endpoints (`PUT /api/policies/:agent`, pause, allowlist), the demo-pay helper and lifecycle signing use server-held testnet demo keys and are not authenticated/admin-gated. UI pages have no wallet signing. Do not expose this demo API as a production service.
- Judge Mode is a checklist card on the Overview page (there is no separate Judge Mode route). x402 is a demo paywall on testnet TUSD (premium data is demo data; not a production payment gateway).
- The public live demo runs through a temporary HTTPS tunnel to the local API + web app; a durable hosted backend and production deployment remain future work.
- Input validation guards `POST /api/jobs` and `/resolve` error surfaces, but lifecycle routes other than `fund` rely on the contract to reject invalid state transitions (returned as `CONTRACT_REJECTED` 422).
- Remote CI is not independently verified; the local `npm run ci` runner passes 7/7 steps.

See `docs/FEATURE-GUIDE.md` for the complete feature inventory and known gaps, `docs/QA.md` for the end-to-end QA run, `docs/EVIDENCE.md` for the testnet proofs and `SUBMISSION.md` for the submission status and judging notes.
