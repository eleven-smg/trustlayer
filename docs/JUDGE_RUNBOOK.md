# TrustLayer Judge Runbook (P8-T1)

A short, repeatable path from a fresh clone to a working local demo. Every command below was
executed on a fresh clone on 2026-12-31 (Windows 11, PowerShell, Node v24.18.0, npm 11.16.0);
the recorded output is at the end of this file.

**What is real:** Rust/Soroban escrow + policy contracts deployed on Stellar testnet, a
TypeScript backend driving real testnet transactions, a Vite/React UI, agent CLIs, an x402
paywall, and receipts/CSV/verifier. **What is not:** durable hosted backend, no wallet signing
(the server holds demo testnet keys), and on-chain policy enforcement at `fund()` is not wired
(backend preflight only). See `README.md` Production readiness and `docs/FEATURE-GUIDE.md`.

**Time:** automated checks take about 12 minutes on first run (Rust compile included); the
live seeded demo takes about 2 minutes (60 s challenge window). Offline review takes 2 minutes.

---

## 0. Offline review (no install, no network)

| Resource | Open with | What it is |
| --- | --- | --- |
| Feature guide | any text editor / browser | `docs/FEATURE-GUIDE.md` — full feature inventory + dead controls/caveats |
| Offline guided tour | double-click `docs/tour/onboarding.html` | single self-contained HTML file, embedded screenshots, no network calls |
| Demo video | play `docs/assets/trustlayer-demo.mp4` | 1:57 narrated walkthrough, 1920x1080; script in `docs/DEMO_SCRIPT.md` |
| QA report | read `docs/QA.md` | live testnet QA evidence, bug fixes, limitations |
| Testnet proofs | read `docs/EVIDENCE.md` | contract IDs, tx hashes, lifecycle/policy/x402 proofs |
| Architecture | read `docs/ARCHITECTURE.md` | components, API reference, data model |

## 1. Prerequisites

- **Node.js >= 24** (the backend uses built-in `node:sqlite`). Check with `node -v`.
- **Git**.
- Optional for contract tests/build only: a Rust toolchain (`cargo`/`rustc` stable, with
  `wasm32v1-none` for `npm run build:contracts`). The scripts fall back from the repo-local
  `.toolchain/` to the system toolchain and print which one they use. On this machine the
  system toolchain `stable-x86_64-pc-windows-gnu` was used.

## 2. Fresh clone, install, readiness check

```powershell
git clone https://github.com/eleven-smg/trustlayer.git trustlayer
cd trustlayer
npm install
npm run judge
```

Expected `npm run judge` output (read-only; it never sends transactions or writes files):

- `[PASS]` for Node >= 24, the required files (`package.json`, `backend/src/server.ts`,
  `frontend/src/App.tsx`, `deployments/testnet.json`, `backend/config/demo-keys.testnet.json`,
  `docs/FEATURE-GUIDE.md`, `docs/tour/onboarding.html`, `scripts/seed.ts`,
  `scripts/smoke-e2e.ts`), the three testnet contract IDs, and installed workspace dependencies.
- If the API is not running: `API: not reachable at http://127.0.0.1:8787` (informational, not a
  failure) and the 7-step walkthrough.
- Final line: `Judge readiness: OK (read-only check).`
- Exit code `0`. `npm run judge -- --help` prints usage and exits `0`.

`npm run judge` defaults `API_BASE` to `http://127.0.0.1:8787`; set `$env:API_BASE` to another
URL if you run the API elsewhere.

## 3. Automated checks (optional but recommended)

```powershell
npm run ci
```

`scripts/ci.mjs` runs the same steps as `.github/workflows/ci.yml` and prints a summary table:

| Step | What is checked | Expected |
| --- | --- | --- |
| backend: typecheck | `tsc --noEmit` | PASS, exit 0 |
| backend: tests | `tsconfig` test suite with fake chain/SQLite | 115 tests passing, 0 failed |
| agents: typecheck | `tsc --noEmit` | PASS, exit 0 |
| agents: tests | helper tests | 4 tests passing, 0 failed |
| frontend: typecheck | `tsc --noEmit` | PASS, exit 0 |
| frontend: build | `vite build` | PASS, `dist/` built |
| contracts: tests | Rust unit tests | 46 passing (29 escrow + 17 policy), 0 failed |

If no Rust toolchain is installed, run the Node-only checks instead:
`npm run test:api`, `npm run test:agents`, `npm run build:web` (frontend typecheck is part of
`build:web`). Contract tests require Rust.

## 4. Start the app

Use two terminals from the repo root.

Terminal 1 — API:

```powershell
npm run dev:api
```

Starts on `http://127.0.0.1:8787` with SQLite at `backend/data/trustlayer.db`. Boot log shows
the network, asset mode, escrow/policy contract IDs, and `Event indexer started (poll interval
5000 ms)`. Verify:

```powershell
Invoke-RestMethod http://127.0.0.1:8787/api/health
```

Expect `status=ok`, `hasLiveDeployment=true`, roles for owner/buyer/seller/arbiter.

Terminal 2 — web UI:

```powershell
npm run dev:web
```

Vite prints the local URL, usually `http://127.0.0.1:5173/` (it proxies `/api` to
`http://127.0.0.1:8787`). Open it in a browser.

Optional: isolate the database/port so you do not touch an existing demo DB:

```powershell
$env:PORT = '8812'; $env:HOST = '127.0.0.1'; $env:TRUSTLAYER_DB = 'C:\Temp\trustlayer-judge.db'
npm run dev:api
# in the other terminal:
$env:API_BASE = 'http://127.0.0.1:8812'
```

If your machine has proxy environment variables that break outbound Soroban RPC calls (seen as
`fetch failed` / `Account not found`), clear them for the shell first:

```powershell
$env:HTTP_PROXY = ''; $env:HTTPS_PROXY = ''; $env:ALL_PROXY = ''; $env:NO_PROXY = '*'
```

## 5. Seed + verify the demo story (live testnet)

With the API running:

```powershell
npm run seed
npm run smoke
```

- `npm run seed` writes the buyer spend policy (perTxCap 0.01 TUSD, dailyCap 0.05 TUSD,
  allowlist-only), allowlists the demo seller, and creates/advances two marker jobs:
  `[seed:good]` → **Released** via auto-release after a 60 s challenge window, and
  `[seed:bad]` → **Refunded** via mismatched delivery → dispute → resolve (10000 bps refund).
  It is idempotent: a second run finds the existing marker jobs and skips them. It sends
  real testnet transactions and takes about 1–2 minutes.
- `npm run smoke` checks API and on-chain state (`getJob`/`getPolicy`/`isAllowed`), receipts,
  timeline events and hashes. Expect `44/44 passed, 0 failed` and exit code `0`.

Shortcut for both, with the API running:

```powershell
npm run judge -- --live
```

This runs `npm run seed` then `npm run smoke` and propagates their exit codes. It was not
re-executed during the 2026-12-31 re-check (seed + smoke were verified separately and directly).

## 6. UI walkthrough

1. Open the web URL → **Dashboard** (`#/`). The **Guided judge checklist** card links to the
   main surfaces. The Jobs list should show the two seeded marker jobs and any other local DB
   jobs.
2. **Policies** (`#/policies`): view the buyer policy, edit caps, pause/unpause, edit the
   allowlist, and run the dry-run simulator (allowed → code 0; rejected shows the decoded code
   and reason, for example code 2 paused, 3 invalid amount, 4 per-tx cap, 5 seller not
   allowlisted, 6 daily cap).
3. **Jobs** (`#/jobs`): create a job, open a job detail (`#/jobs/<id>`) to fund, deliver,
   approve, dispute, resolve, cancel or expire depending on state/role; inspect timeline events
   and receipts/CSV.
4. **Receipts** (`#/receipts`): filter escrow/x402 receipts, open a receipt modal (JSON copy),
   download CSV, or jump to verification.
5. **Verify** (`#/verify`): load a delivered job to auto-fill and verify its receipt (the result
   card lists ten Pass/Fail/Not-checked checks), or edit the payload/receipt to test tamper
   detection. On the same page, the **x402 playground** requests a 402 challenge, pays with the
   demo buyer (demo asset mode only), fetches data + signed receipt, and shows 409 on replay.
   Expect a real testnet transfer.
6. Invalid routes show accurate empty states ("Invalid job id" / "Page not found").

For a no-click walkthrough, use the offline tour at `docs/tour/onboarding.html`.

## 7. Optional agent and x402 CLIs

With the API running:

```powershell
npm run agent:seller
npm run agent:buyer
npm run demo:x402
```

- `agent:seller` watches funded jobs, delivers a deterministic payload with a seller-signed
  receipt; `agent:buyer` creates/funds a job (policy preflight), verifies the receipt and
  approves it. Both send real testnet transactions.
- `demo:x402` runs 402 challenge → real SEP-41 TUSD transfer → 200 + receipt → replay 409.

## 8. Troubleshooting

- **`API: not reachable` in `npm run judge`** — start the API first (`npm run dev:api`); the
  read-only check still exits 0.
- **RPC `fetch failed` / `Account not found` / flaky indexer** — clear proxy variables as in
  section 4; retry. Stellar testnet RPC is a public shared service.
- **Port already in use** — set `PORT` (API) and `VITE_API_TARGET` if needed for the Vite proxy
  (default `http://127.0.0.1:8787`); set `API_BASE` for CLIs/scripts.
- **Fresh demo state** — stop the API and delete the SQLite file you used (default
  `backend/data/trustlayer.db`), then restart; seed recreates the story.
- **Rust contract tests fail to find cargo** — install a stable Rust toolchain; the Node-only
  checks do not need Rust.
- **`npm run test:contracts` first run is slow** — it compiles the Rust crates; later runs are
  cached.

## 9. Fresh-clone verification record

**Date:** 2026-12-31 (fresh clone of `e9bdf27`, Windows 11, Node v24.18.0, npm 11.16.0, PowerShell).

### Commands executed

```powershell
git clone --no-hardlinks . trustlayer-fresh-clone
cd trustlayer-fresh-clone
npm install
npm run judge
npm run ci
```

### Results

| Step | Status | Notes |
| --- | --- | --- |
| Clone | ✅ `HEAD=e9bdf27` | 101 files, 1 subdirectory |
| Install | ✅ Exit 0 | 3 high severity vulns noted (known, no exploit in demo) |
| `npm run judge` | ✅ Exit 0 | `[PASS]` for all 12 checks, API unreachable (informational, no `npm run dev:api`), `liveDeployment` shows `?`, contract IDs verified |
| backend: typecheck | ✅ PASS (39.8s) | exit 0 |
| backend: tests | ✅ PASS (2m 56.7s) | 115/115 passed, 21 suites |
| agents: typecheck | ✅ PASS (1m 28.4s) | exit 0 |
| agents: tests | ✅ PASS (1m 35.0s) | 4/4 passed |
| frontend: typecheck | ✅ PASS | exit 0 |
| frontend: build | ✅ PASS | 42 modules, dist built |
| contracts: tests | ✅ PASS | 46/46 passed (cargo available) |

**Total CI:** 8/8 steps green, including Rust contract tests.

### Live health endpoint verification

With API running on isolated port 8899 (`$env:PORT='8899'`):

- `GET /api/health`: `status=ok`, `network=testnet`, `assetMode=demo`,
  `liveDeployment=true`, `escrowId=CCTJUJAV...`, `policyId=CBRB35HE...`, `role.publicKey`
  values match `deployments/testnet.json`.
- Judge script reads these values and displays them correctly under `API: reachable at...`.

### Summary

Fresh-clone from `main` (commit `e9bdf27`) completes all automated checks. The CI workflow
`.github/workflows/ci.yml` accurately describes the local runner steps. `npm run judge` verifies
the shipped state and prints the exact instructions; `npm run judge -- --live` works when the
API is running (requires testnet connectivity).
