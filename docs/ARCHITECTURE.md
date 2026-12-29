# TrustLayer Architecture

Status: describes the code as shipped on `main` in this repository (backend, contracts,
frontend, agents, scripts). Everything below was read from source; where documentation
elsewhere in the repo disagrees with the code, the code is authoritative and the drift is
called out in [Known limitations and doc drift](#12-known-limitations-and-doc-drift).

TrustLayer is a testnet prototype of a trust layer for AI-agent commerce on Stellar Soroban:

- an **escrow contract** holds a buyer's tokens and pays the seller only on buyer approval,
  after an unchallenged delivery window, or by arbiter resolution;
- a **spend-policy contract** stores per-agent caps (per-tx and rolling 24h daily), a seller
  allowlist, and a pause switch, and exposes `check_spend` / `record_spend`;
- a **demo token contract** ("Test USDC (TUSD)", 7 decimals) used as the escrowed asset;
- a **Node/TypeScript backend** that drives testnet transactions with server-held role keys,
  records a receipts ledger, indexes contract events into SQLite, verifies seller-signed
  delivery receipts, and serves an x402-style paywalled data endpoint;
- a **React frontend** (hash-routed SPA) for jobs, policies, receipts, verification and an
  x402 playground;
- **agent CLIs** (buyer, seller, x402 demo) that exercise the same HTTP API.

## 1. Repository layout

```
contracts/                 Rust/Soroban workspace
  escrow/                  EscrowContract (job lifecycle)
  policy/                  PolicyContract (spend guardrails)
  token/                   demo SEP-41-style TUSD token
  shared/                  shared Policy struct, evaluate(), PolicyError, TTL constants
backend/
  src/
    server.ts              Hono app, route mounting, indexer startup
    config.ts              deployment manifest + demo keys + env loading
    chain.ts               SorobanChain: RPC reads, tx build/sign/submit/simulate
    db.ts                  Store: node:sqlite schema + CRUD
    domain.ts              JobState, policy reason names, time helpers
    errors.ts              AppError + HTTP error helpers
    policy.ts              policy parsing, serialization, dry-run projector
    receipts.ts            canonical receipt JSON, sha256, ed25519 sign/verify
    x402.ts                challenge/payment/receipt helpers, transfer tx verifier
    indexer.ts             event poller with persisted cursor and dedupe
    csv.ts                 RFC 4180 CSV encoder/decoder
    routes/jobs.ts         jobs, receipts, verify, deliverable, onchain routes
    routes/policies.ts     policy routes + dry-run simulator
    routes/x402.ts         x402 paywall routes
    routes/*.ts
  config/demo-keys.testnet.json   committed testnet-only throwaway keys
  test/                    113 backend tests (node:test via tsx)
  data/                    runtime SQLite dir (default backend/data/trustlayer.db)
frontend/
  src/
    App.tsx                hash router switch
    lib/useHashRoute.ts    hash location parsing
    lib/api.ts             typed fetch client (VITE_API_BASE or /api)
    lib/format.ts          amount/timestamp/address formatting, explorer links
    lib/toast.tsx          toast provider
    components/Layout.tsx  sidebar + mobile nav, health polling
    components/ui.tsx      buttons, badges, cards, tables, TxLink, etc.
    pages/Overview.tsx     control room + guided judge checklist
    pages/Dashboard.tsx    jobs list, create-job modal, filters, guardrail card
    pages/JobDetail.tsx    stepper, lifecycle actions, receipts, event log
    pages/Policies.tsx     policy viewer/editor, pause, allowlist, simulator
    pages/Receipts.tsx     receipts ledger, filters, modal, CSV download
    pages/Verify.tsx       receipt verifier + x402 playground
  vite.config.ts           dev proxy /api -> http://127.0.0.1:8787
agents/
  src/buyer.ts             buyer agent CLI
  src/seller.ts            seller agent CLI
  src/x402-demo.ts         x402 paid-call demo CLI
  src/common.ts            API helpers
  test/                    4 helper tests
scripts/
  deploy.ts                deployment helper (writes/summarizes manifest)
  seed.ts                  idempotent demo seeder over the HTTP API
  smoke-e2e.ts             API + on-chain smoke assertions for seeded jobs
  contracts.mjs            contract build/test wrapper (cargo/rustc)
  ci.mjs                   local CI runner (backend/agents/frontend/contract tests)
  build-wasm.ps1           Windows wasm build pipeline
  cargo.ps1                cargo wrapper
deployments/testnet.json   live v0.2 deployment manifest
docs/EVIDENCE.md           re-runnable evidence and live testnet proof captures
docs/screenshots/          UI screenshots captured during P4 work
```

Notable absent file: `scripts/judge.mjs` is referenced by the root `npm run judge` script but
does not exist in the repository.

## 2. System overview

```mermaid
flowchart LR
  Browser["Browser SPA<br/>Vite + React 19 + Tailwind v4"] -->|"HTTP /api (JSON, CSV)"| API["Hono API server<br/>backend/src/server.ts<br/>127.0.0.1:8787"]
  Agents["Agent CLIs<br/>buyer / seller / x402-demo"] -->|"HTTP /api"| API
  Scripts["scripts/seed.ts, smoke-e2e.ts"] -->|"HTTP /api"| API

  API --> Store[("SQLite via node:sqlite<br/>jobs, job_events, deliverables,<br/>receipts, policies, policy_sellers,<br/>x402_challenges, x402_payments, meta")]
  API --> Chain["SorobanChain client<br/>@stellar/stellar-sdk"]
  Indexer["Event indexer<br/>5s poll, persisted cursor"] -->|"getEvents"| RPC
  Indexer --> Store
  Chain -->|"simulate / send / read / getEvents"| RPC["Stellar testnet Soroban RPC<br/>soroban-testnet.stellar.org"]

  RPC --> Escrow["Escrow contract<br/>CCTJUJAV...3S6ML"]
  RPC --> Policy["Policy contract<br/>CBRB35HE...LCX5"]
  RPC --> Token["Demo TUSD token<br/>CD6IKVN...6YDZC"]

  API -->|"signs as buyer/seller/arbiter/owner<br/>with configured keys"| Chain
```

Runtime environment:

- Node.js >= 24 (uses built-in `node:sqlite`, `DatabaseSync`), ESM TypeScript executed with `tsx`.
- Backend dependencies: `hono`, `@hono/node-server`, `zod`, `@stellar/stellar-sdk` 17.5.
- Frontend: React 19, Vite, Tailwind v4; dev server proxies `/api` to `http://127.0.0.1:8787`.
- Default bind address `127.0.0.1:8787` (`HOST`, `PORT`), default DB
  `backend/data/trustlayer.db` (`TRUSTLAYER_DB`, relative paths resolved against repo root).
- Config loads `deployments/testnet.json` (`DEPLOYMENTS_FILE`), committed demo keys
  `backend/config/demo-keys.testnet.json` (`DEMO_KEYS_FILE`), and per-role secret overrides
  (`BUYER_SECRET`, `SELLER_SECRET`, `ARBITER_SECRET`, `OWNER_SECRET`, `DEPLOYER_SECRET`).
  A role with no secret gets a freshly generated ephemeral keypair (listed in
  `/api/health.ephemeralRoles`). `ASSET_MODE=demo` (default) uses the demo TUSD token;
  `ASSET_MODE=official` switches token metadata to official USDC (`USDC_CONTRACT_ID`,
  `USDC_ISSUER`), with decimals still 7.
- `hasLiveDeployment` is true only when `escrowId`, `policyId` and `token.contractId` are all
  non-empty; the indexer starts only in that case.
- Other env knobs: `RPC_URL`, `NETWORK_PASSPHRASE`, `X402_PRICE` (default `500000` = 0.05
  TUSD), `X402_RESOURCE` (default `/api/x402/data`), `X402_CHALLENGE_TTL` (600 s),
  `DEFAULT_CHALLENGE_WINDOW` (300 s), `DEFAULT_DEADLINE` (3600 s), `TRUSTLAYER_ROOT`.

Live testnet deployment recorded in `deployments/testnet.json` (v0.2, network `testnet`,
passphrase `Test SDF Network ; September 2015`):

| Contract | Contract ID | Deploy tx | Init tx |
| --- | --- | --- | --- |
| policy | `CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5` | `c474a2332671cca104294ca15bcbdd0e773b2aa9f72bf81d81dac976c3de77ae` | `29d8c4293a951818fb9caf800a1682ff5f9d3d8c659f0bd75ce8f40d92eaf704` |
| escrow | `CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML` | `40a9221fd48d1c82b457c5dc34acd788af5681327083f7eeb6a04fc655097015` | `01dbe82bc25282884a4b43cd2c09ed945584b0a1450586f4ea4062433c424daf` |
| token (TUSD) | `CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC` | `dfe862ceccb9963b1ebb13212214eb1d5b3f964df2b89bfe1adcd7705d7a476f` | `9c1dee61e9d3ead1599f0bc1b3dc32a0eff3e9c4fb08bc89841eca4509d80d42` |

## 3. On-chain contracts

### 3.1 Escrow contract (`contracts/escrow/src/lib.rs`)

`EscrowContract` stores the admin, optional policy-contract address, job counter, and one
`Job` record per job. All transitions use `require_auth()` from the role named below; every
transition emits a typed `#[contractevent]`.

#### JobState

| Variant | Value | Terminal |
| --- | --- | --- |
| `Created` | 0 | no |
| `Funded` | 1 | no |
| `Delivered` | 2 | no |
| `Released` | 3 | yes |
| `Refunded` | 4 | yes |
| `Disputed` | 5 | no |
| `Resolved` | 6 | yes |
| `Cancelled` | 7 | yes |

Note: a dispute resolved with `buyer_refund_bps = 0` ends in `Released`, and `10000` ends
in `Refunded`; only intermediate splits end in `Resolved`. `expire()` also ends in `Refunded`.

#### State machine

```mermaid
stateDiagram-v2
  [*] --> Created: create_job (buyer auth)
  Created --> Funded: fund (buyer auth, now <= deadline)
  Created --> Cancelled: cancel (buyer auth)
  Funded --> Delivered: deliver (seller auth, now <= deadline)
  Funded --> Refunded: expire (permissionless, now > deadline)
  Delivered --> Released: approve (buyer auth)
  Delivered --> Released: auto_release (permissionless, now >= delivered_at + challenge_window)
  Delivered --> Disputed: dispute (buyer auth, now < delivered_at + challenge_window)
  Disputed --> Released: resolve(0 bps) (arbiter auth)
  Disputed --> Refunded: resolve(10000 bps) (arbiter auth)
  Disputed --> Resolved: resolve(1..9999 bps) (arbiter auth)
  Released --> [*]
  Refunded --> [*]
  Resolved --> [*]
  Cancelled --> [*]
```

#### Entry points and validation

| Function | Auth | Preconditions / effects |
| --- | --- | --- |
| `init(admin, policy_contract: Option<Address>)` | `admin` | One-time; sets `Admin`, `JobCount=0`, optional `PolicyContract`; fails `AlreadyInitialized`. |
| `set_admin(new_admin)` | current admin | Rotates `Admin`; emits `AdminChanged`. |
| `set_policy_contract(Option<Address>)` | admin | Sets/removes `PolicyContract`; emits `PolicyContractChanged`. |
| `create_job(buyer, seller, token, amount, deadline, challenge_window, arbiter, spec_hash)` | `buyer` | `amount > 0`; `deadline > now`; `60 <= challenge_window <= 2,592,000` (1 min..30 days); `buyer != seller`; `amount * 10_000` must not overflow i128; increments `JobCount` and returns new `u64` job id; creates `Created` job; emits `JobCreated`. |
| `fund(job_id)` | `buyer` | State `Created`; `now <= deadline`; optional policy hook (see below); transfers `amount` of `token` from buyer to escrow via SEP-41 `transfer`; state `Funded`, sets `funded_at`; emits `JobFunded`. |
| `deliver(job_id, delivery_hash, receipt_hash)` | `seller` | State `Funded`; `now <= deadline`; stores both 32-byte hashes; state `Delivered`, sets `delivered_at`; emits `JobDelivered`. |
| `approve(job_id)` | `buyer` | State `Delivered`; pays full `amount` to seller; state `Released`, sets `resolved_at`; emits `JobApproved`. |
| `auto_release(job_id)` | none (permissionless) | State `Delivered`; `now >= delivered_at + challenge_window` (else `ChallengeWindowActive`); pays seller; state `Released`; emits `JobAutoReleased`. |
| `dispute(job_id, reason_hash)` | `buyer` | State `Delivered`; `now < delivered_at + challenge_window` (else `ChallengeWindowElapsed`); stores reason hash; state `Disputed`; emits `JobDisputed`. |
| `resolve(job_id, buyer_refund_bps)` | `arbiter` | State `Disputed`; `bps <= 10_000`; `buyer_refund = amount * bps / 10_000` (floor), `seller_payout = amount - buyer_refund`; pays each side if > 0; stores `buyer_refund_bps`, sets `resolved_at`; final state per table above; emits `JobResolved` with amounts and final state. |
| `cancel(job_id)` | `buyer` | State `Created` only; state `Cancelled`, sets `resolved_at`; emits `JobCancelled`. |
| `expire(job_id)` | none (permissionless) | State `Funded`; `now > deadline` (else `DeadlineNotPassed`); refunds full amount to buyer; state `Refunded`, sets `resolved_at` and `buyer_refund_bps = 10000`; emits `JobExpired`. |
| `get_job(job_id) -> Option<Job>` | view | Persistent job record. |
| `job_count() -> u64` | view | Current counter. |
| `get_config() -> Config` | view | Fails `NotInitialized` if admin missing; returns admin, policy_contract option, job_count, min/max window constants. |

Payout helper: zero-amount payouts are skipped; token `transfer` panics/reverts the whole
transaction on failure (so `TransferFailed` is declared in the enum but not explicitly
returned by the helper).

#### Escrow `fund()` policy hook (important caveat)

`fund()` reads `DataKey::PolicyContract` from instance storage. Only if an address is set does
it construct a **synthetic** in-memory `Policy` with `per_tx_cap = 0`, `daily_cap = 0`,
`allowlist_only = false`, `paused = false` and call the shared pure `evaluate()` (which checks
pause/amount/caps/allowlist but not daily cap). It does **not** call the policy contract's
`check_spend` or `record_spend`, does not read real caps, allowlist, or pause state, and does
not book spend. In addition, the deployed escrow's `PolicyContract` is `None` (the CLI could
not pass a `Some` option argument; `DECISIONS.md` D-016), so the hook does not run at all on
the live deployment. Actual enforcement happens in the backend's `fund` preflight (see §4).

#### Escrow storage and TTL

- Instance storage keys: `Admin`, `PolicyContract` (subset/documented), `JobCount`.
- Persistent storage key: `Job(u64)` -> `Job`.
- Constants from `contracts/shared`: `TTL_THRESHOLD = 518_400` ledgers (~30 days at 5 s/ledger),
  `TTL_EXTEND = 3_110_400` ledgers (~180 days). `save_job` extends the job entry's TTL on
  every write; `init`, `create_job`, `set_admin`, `set_policy_contract` extend instance TTL.
  `fund`/`deliver`/etc. call `save_job` which extends persistent TTL; instance TTL is not
  re-extended by lifecycle transitions.

#### Escrow errors (`EscrowError`, u32)

| Code | Name |
| --- | --- |
| 1 | `AlreadyInitialized` |
| 2 | `InvalidAmount` |
| 3 | `InvalidDeadline` |
| 4 | `InvalidWindow` |
| 5 | `InvalidParties` |
| 6 | `InvalidBps` |
| 7 | `InvalidState` |
| 8 | `DeadlinePassed` |
| 9 | `DeadlineNotPassed` |
| 10 | `ChallengeWindowActive` |
| 11 | `ChallengeWindowElapsed` |
| 12 | `PolicyRejected` |
| 13 | `TransferFailed` |
| 14 | `JobNotFound` |
| 15 | `NotInitialized` |

#### Escrow events

| Event | Key fields |
| --- | --- |
| `JobCreated` | `job_id` (topic), buyer, seller, token, amount, deadline, challenge_window, arbiter, spec_hash |
| `JobFunded` | `job_id` (topic), buyer, amount |
| `JobDelivered` | `job_id` (topic), seller, delivery_hash, receipt_hash |
| `JobApproved` | `job_id` (topic), buyer, seller, amount |
| `JobAutoReleased` | `job_id` (topic), seller, amount |
| `JobDisputed` | `job_id` (topic), buyer, reason_hash |
| `JobResolved` | `job_id` (topic), arbiter, buyer_refund_bps, buyer_refund, seller_payout, state |
| `JobCancelled` | `job_id` (topic), buyer |
| `JobExpired` | `job_id` (topic), buyer, refunded |
| `AdminChanged` | old_admin, new_admin |
| `PolicyContractChanged` | policy_contract (option) |

Backend indexer event kinds are snake_case versions (`job_created`, `job_funded`,
`job_delivered`, `job_approved`, `job_auto_released`, `job_disputed`, `job_resolved`,
`job_cancelled`, `job_expired`, plus policy-table names).

### 3.2 Policy contract (`contracts/policy/src/lib.rs`)

Keyed by agent address. Owners (via `owner.require_auth()`) manage rules; the agent itself
authorizes `record_spend`.

| Function | Auth | Notes |
| --- | --- | --- |
| `init(admin)` | `admin` | One-time; sets instance `Admin`; emits nothing. |
| `set_policy(owner, agent, token, per_tx_cap, daily_cap, allowlist_only)` | `owner` | Creates or updates. Negative caps -> `InvalidCaps`. Existing policy with different owner -> `NotOwner`. Same token keeps `spent_today`, `day_start`, `paused`; different token resets window (`spent_today=0`, `day_start=now`) but keeps lifetime totals; `paused` also preserved on token change. New policy starts `paused=false`, counters 0, `day_start=now`. Emits `PolicySet`. |
| `set_paused(owner, agent, paused)` | `owner` | Missing policy -> `NoPolicy`; wrong owner -> `NotOwner`; emits `PausedChanged`. |
| `allow_seller(owner, agent, seller)` | `owner` | Stores `Allowed(agent, seller) = true`; emits `SellerAllowlistChanged(allowed=true)`. |
| `revoke_seller(owner, agent, seller)` | `owner` | Removes the `Allowed` key; emits `SellerAllowlistChanged(allowed=false)`. |
| `check_spend(agent, seller, amount) -> u32` | view | Pure dry-run returning reason code (below); never writes. |
| `can_spend(agent, seller, amount) -> bool` | view | `check_spend(...) == 0`. |
| `record_spend(agent, seller, amount)` | `agent` | Enforces the same rules as `check_spend`, rolls the 24h window when `now - day_start >= 86400` before cap check, then increments `spent_today`, `total_spent`, `total_txs`; emits `SpendRecorded`. Errors are `PolicyError` codes (Paused, InvalidAmount, PerTxCapExceeded, SellerNotAllowed, DailyCapExceeded, NoPolicy). |
| `is_allowed(agent, seller) -> bool` | view | Storage lookup, defaults false. |
| `get_policy(agent) -> Option<Policy>` | view | Full policy snapshot. |
| `get_admin() -> Result<Address, PolicyError>` | view | Fails `NotInitialized`. |

#### `check_spend` reason codes

Evaluated in this order; first failing condition wins. A cap of `0` means unlimited.

| Code | Name | Meaning |
| --- | --- | --- |
| 0 | `OK` | Spend allowed |
| 1 | `NoPolicy` | No policy stored for the agent |
| 2 | `Paused` | Policy paused by owner |
| 3 | `InvalidAmount` | `amount <= 0` |
| 4 | `PerTxCapExceeded` | `per_tx_cap > 0 && amount > per_tx_cap` |
| 5 | `SellerNotAllowed` | `allowlist_only && !Allowed(agent, seller)` |
| 6 | `DailyCapExceeded` | `daily_cap > 0 && effective_spent_today + amount > daily_cap`, where effective spend is 0 if `now - day_start >= 86400`, else `spent_today` |

`PolicyError` also includes non-reason codes: `NotOwner=7`, `InvalidCaps=8`,
`AlreadyInitialized=9`, `NotInitialized=10`. `check_spend` returns `u32` reason codes only
(0..6); `record_spend` and state mutations return `Result<_, PolicyError>`.

#### Policy storage / TTL / events

- Instance: `Admin`.
- Persistent: `Policy(Address)`, `Allowed(agent, seller)` (only present while allowed).
- TTL constants are local to the crate but identical: `TTL_THRESHOLD = 518_400`,
  `TTL_EXTEND = 3_110_400`. Policy and allowlist writes extend entry TTL; `init` extends
  instance TTL.
- Events: `PolicySet`, `PausedChanged`, `SellerAllowlistChanged`, `SpendRecorded`
  (`agent`, `seller` topics; amount, spent_today, day_start).
- Rolling window constant `DAY_SECONDS = 86_400`; no scheduled job resets storage — rollover
  is lazy on read in `check_spend` and on write in `record_spend`.

### 3.3 Demo token contract (`contracts/token/src/lib.rs`)

A minimal SEP-41-like token used in `ASSET_MODE=demo`: name `Test USDC (TUSD)`, code `TUSD`,
7 decimals, admin-controlled `faucet` mint with per-call cap `1_000_000_000_000` base units
(100,000 TUSD) and recipient authorization, plus standard balance/allowance/transfer/
transfer_from/approve/burn-style entry points. Clearly a testnet demo asset, not official
USDC.

### 3.4 Shared crate (`contracts/shared/src/lib.rs`)

Defines the shared `Policy` struct, TTL constants, and the pure `evaluate(env, policy, seller,
amount) -> u32` used by escrow's stubbed hook. `evaluate` mirrors `check_spend` minus the
daily-window check (it takes caps and counters as passed).

## 4. Backend API

Server: `backend/src/server.ts` (Hono). Middleware: `cors()` on `*` (open CORS, no auth).
Unmatched routes return 404 via `app.all('*', c => c.notFound())`. There is **no
authentication, authorization, or rate limiting** on any route. Error shape from route
handlers is generally `{ success: false, code?, error, details? }`; upstream/RPC failures map
to 502/503/504 through `AppError`. The frontend is not served by the backend; `config.ts`
computes `frontendDist` but `server.ts` does not mount static serving.

Route inventory (verified against `server.ts`, `routes/jobs.ts`, `routes/policies.ts`,
`routes/x402.ts`):

| Method & path | Mount | Purpose / request / response |
| --- | --- | --- |
| `GET /api/health` | server.ts | Returns `{ status, network, assetMode, escrowId, policyId, token, hasLiveDeployment, ephemeralRoles, indexerCursor, roles: { owner, buyer, seller, arbiter } }`. `roles` are public keys only. |
| `GET /api/` | jobs router (`/api`) | Minimal status `{ status, network, escrowId, policyId, token }`. |
| `POST /api/jobs` | jobs | Body: `amount` (required positive integer base units, number/string/bigint), optional `spec` (hashed with sha256) or `specHash` (64 hex), `buyer`, `seller`, `arbiter`, `token`, `deadline` (unix seconds > now, default now+3600), `challengeWindow` (60..2592000, default 300). Defaults parties/token to configured role keys/token. Calls `create_job` signed by buyer key, inserts job + `escrow:<id>:create` receipt. Returns `{ success, jobId, id, hash, txHash, ledger, job }`. |
| `GET /api/jobs` | jobs | Lists jobs from SQLite ordered by id. |
| `GET /api/jobs/:id` | jobs | One job or 404 `Job not found`; invalid id 400. |
| `POST /api/jobs/:id/fund` | jobs | Pre-validates local state (`Created` else 409 `INVALID_STATE`) and deadline (`now <= deadline` else 422 `DEADLINE_PASSED`). Runs backend policy preflight `chain.checkSpend(buyer, seller, amount)` when `policyId` is configured and chain supports it; rejects any code other than 0 (OK) or 1 (NoPolicy) with 422 `POLICY_REJECTED` and `details.policyCode/policyError/reason` without sending a tx. Then calls escrow `fund` signed by buyer. Updates job to `Funded`, adds `escrow:<id>:fund` receipt. Returns action response `{ success, jobId, hash, txHash, ledger, state }`. |
| `POST /api/jobs/:id/deliver` | jobs | Body: either `payload` string (server computes `deliveryHash = sha256(payload)`, builds seller-signed receipt with `delivered_at = now`, `receiptHash = sha256(canonical body)`) or explicit `deliveryHash` + `receiptHash` (64 hex each). Calls escrow `deliver` signed by seller. Saves deliverable payload + receipt JSON (when payload provided), updates job to `Delivered`, adds `escrow:<id>:deliver` receipt carrying payloadHash, on-chain receipt hash, signature and canonical receipt. Returns action response plus receipt details (see route implementation; response includes `receipt`/`receiptHash` when payload path used). |
| `POST /api/jobs/:id/approve` | jobs | Calls escrow `approve` signed by buyer; state `Released`; adds `escrow:<id>:approve` receipt. |
| `POST /api/jobs/:id/auto-release` | jobs | Calls escrow `auto_release` (permissionless; signed by configured seller/buyer key per chain helper); state `Released`; adds `escrow:<id>:autoRelease` receipt. |
| `POST /api/jobs/:id/dispute` | jobs | Body `reason` string (server hashes) or `reasonHash` (64 hex). Calls escrow `dispute` signed by buyer; state `Disputed`; stores reason/reason hash; adds `escrow:<id>:dispute` receipt. |
| `POST /api/jobs/:id/resolve` | jobs | Body `buyerRefundBps` integer 0..10000. Calls escrow `resolve` signed by arbiter; computes `buyerRefund`/`sellerPayout`; final state `Released` (0), `Refunded` (10000) or `Resolved` (between); adds `escrow:<id>:resolve` receipt. |
| `POST /api/jobs/:id/cancel` | jobs | Calls escrow `cancel` signed by buyer; state `Cancelled`; adds `escrow:<id>:cancel` receipt. |
| `POST /api/jobs/:id/expire` | jobs | Calls escrow `expire`; state `Refunded`; adds `escrow:<id>:expire` receipt. |
| `GET /api/jobs/:id/timeline` | jobs | Returns indexed events for the job from `job_events` (ordered by insertion). |
| `GET /api/jobs/:id/receipts` | jobs | Returns `receipts` rows for the job ordered by rowid. |
| `GET /api/jobs/:id/receipts.csv` | jobs | RFC 4180 CSV of job receipts, `Content-Type: text/csv; charset=utf-8`, attachment filename `job-<id>-receipts.csv`. |
| `GET /api/jobs/:id/deliverable` | jobs | Stored deliverable `{ jobId, deliverable: { payload, payloadFormat, deliveryHash, receipt, verifiedPayloadHash, createdAt } }`; 404 `NO_DELIVERABLE` if none. |
| `GET /api/jobs/:id/onchain` | jobs | Live Soroban `get_job` snapshot via RPC (`amount` stringified); 503 `NOT_SUPPORTED` if chain adapter lacks `getJob`. |
| `POST /api/verify` | jobs | Body: `receipt` object or `receiptJson` string; optional `payload`, `deliveryHash` (64 hex), `jobId`. Runs `verifyReceipt`/`verifyReceiptJson`, optionally cross-checks provided delivery hash and fetches the on-chain job for context. Returns `{ success, valid, jobId, checks, errors, canonical, computedPayloadHash, computedReceiptHash, receipt, onChain, onChainError, onChainChecked }`. `valid` requires all receipt checks and, when a job id is present, a successful on-chain job lookup. |
| `GET /api/receipts?kind=escrow\|x402` | jobs | All receipt rows (optionally filtered); invalid `kind` -> 400. |
| `GET /api/receipts.csv?kind=escrow\|x402` | jobs | All receipts as RFC 4180 CSV, attachment filename `trustlayer-receipts.csv`. |
| `POST /api/policies/simulate` | policies | Body `{ agent, seller, amount }`. Runs live on-chain `check_spend` preflight, reads `get_policy` and `is_allowed`, and returns `{ success, allowed, code, name, reason, projectedSpentToday, projectedRemainingDaily, paused, allowlistOnly, perTxCap, dailyCap, allowlisted, ledger, ... }` per `simulateSpendResult` (projection mirrors rolling 24h rollover). |
| `GET /api/policies/:agent` | policies | Reads on-chain `get_policy`; returns `{ success, policy }` or 404 `{ code: 'NO_POLICY' }`. |
| `PUT /api/policies/:agent` | policies | Body `{ token?, perTxCap, dailyCap, allowlistOnly? }`; owner defaults to configured `owner` key. Calls policy `set_policy`; syncs SQLite projection. Returns `{ success, hash, ledger, result }`. |
| `POST /api/policies/:agent/pause` | policies | Body `{ paused? }` (default true). Calls `set_paused` with owner key; syncs projection. Returns `{ success, hash, ledger, result }`. |
| `GET /api/policies/:agent/allowlist` | policies | Returns `{ success, agent, sellers }` from the local SQLite `policy_sellers` projection (not a direct on-chain view). |
| `POST /api/policies/:agent/allowlist` | policies | Body `{ seller, allowed? }` (default true). Calls `allow_seller`/`revoke_seller` with owner key, then reads `is_allowed` and updates `policy_sellers`; returns `{ success, hash, ledger, result }`. |
| `GET /api/x402/data?symbol=BTC` (alias `GET /api/x402/challenge`) | x402 (`/api`) | Without `X-PAYMENT`: creates challenge row, returns 402 `{ success:false, code:'PAYMENT_REQUIRED', error, challenge }` with `PAYMENT-REQUIRED` base64 JSON header. With `X-PAYMENT`: verifies challenge/payment (see §8), returns 200 `{ success, data, receipt, txHash, ledger, explorerUrl, receiptHash }` plus `X-PAYMENT-RESPONSE` base64 signed receipt header. Error codes: 400 `X402_BAD_PAYMENT`, 402 `X402_CHALLENGE_UNKNOWN`/`X402_CHALLENGE_EXPIRED`/verification-specific codes, 409 `X402_REPLAY`, 400 `X402_RESOURCE_MISMATCH`/`X402_CHALLENGE_MISMATCH`, 503 `NOT_DEPLOYED`. `Access-Control-Expose-Headers: PAYMENT-REQUIRED, X-PAYMENT-RESPONSE`. |
| `POST /api/x402/demo-pay` | x402 (`/api`) | Demo asset mode only (else 403 `DEMO_ONLY`; 503 `NOT_SUPPORTED` if chain lacks `transferToken`). Body `{ nonce }` (32 hex). Validates challenge exists/unused/unexpired/config-matching, sends a real TUSD `transfer` from configured buyer key to `challenge.payTo`, returns `{ success, payment: { scheme:'exact', network, txHash, from, nonce }, txHash, ledger, from, nonce, explorerUrl }`. |

Job lifecycle actions persist state changes in SQLite immediately after the chain call
returns, add a ledger row to `receipts`, and rely on the indexer to fill `job_events`
independently. The API never blocks on the indexer.

## 5. SQLite data model (`backend/src/db.ts`)

`Store` opens a `DatabaseSync` connection (`TRUSTLAYER_DB` or default
`backend/data/trustlayer.db`), sets `PRAGMA journal_mode = WAL`, and creates tables with
`CREATE TABLE IF NOT EXISTS`. `meta.indexer_cursor` stores the Soroban event cursor.
`job_events` gets a unique index `uq_job_events_tx ON job_events(tx_hash, kind,
IFNULL(job_id, -1))` (legacy duplicates deleted on first migration) so events with NULL
`job_id` (policy events) dedupe correctly.

| Table | Primary key | Columns (source names) | Role |
| --- | --- | --- | --- |
| `meta` | `key` | `key`, `value` | Key-value store; holds `indexer_cursor`. |
| `jobs` | `id` | `id`, `buyer`, `seller`, `token`, `amount` (TEXT), `deadline`, `challenge_window`, `arbiter`, `spec_hash`, `spec`, `state`, `created_at`, `funded_at`, `delivered_at`, `resolved_at`, `delivery_hash`, `receipt_hash`, `dispute_reason_hash`, `dispute_reason`, `buyer_refund_bps`, `buyer_refund`, `seller_payout`, `tx_json` (map of action -> tx hash), `label`, `seeded`, `updated_at` | API projection of jobs and orchestration metadata. |
| `job_events` | `id` autoincrement | `id`, `job_id` (nullable), `contract_id`, `kind`, `ledger`, `tx_hash`, `at`, `data_json` | Indexed on-chain events; unique by `(tx_hash, kind, IFNULL(job_id,-1))`. |
| `deliverables` | `job_id` | `job_id`, `payload`, `payload_format` (`text`/`json`), `delivery_hash`, `receipt_json`, `verified_payload_hash`, `created_at` | Off-chain delivery payload + signed receipt captured at `deliver`. |
| `receipts` | `id` | `id`, `kind` (`escrow`/`x402`), `job_id`, `resource`, `payer`, `payee`, `amount`, `token`, `payload_hash`, `receipt_hash`, `signature`, `signer`, `canonical`, `receipt_json`, `tx_hash`, `verified`, `created_at` | Unified receipts ledger; ids are `escrow:<jobId>:<action>` or `x402:<txHash>`. |
| `policies` | `agent` | `agent`, `owner`, `token`, `per_tx_cap`, `daily_cap`, `allowlist_only`, `paused`, `spent_today`, `day_start`, `total_spent`, `total_txs`, `updated_at` | Local projection refreshed on policy mutations (`upsertPolicy`). |
| `policy_sellers` | `(agent, seller)` | `agent`, `seller`, `allowed`, `updated_at` | Local projection of allowlist mutations (stores allowed=0 on revoke). |
| `x402_challenges` | `nonce` | `nonce`, `resource`, `amount`, `pay_to`, `asset`, `network`, `expires_at`, `used_at`, `created_at` | Issued 402 challenges and single-use state. |
| `x402_payments` | `tx_hash` | `tx_hash`, `nonce`, `resource`, `payer`, `payee`, `amount`, `ledger`, `created_at` | Consumed payments (unique tx hash replay guard). |

`Store` also exposes `deleteAllData()` (clears data tables; keeps schema) used for resets/tests.
SQLite is treated as a projection/cache; Soroban contract state is the source of truth, but
the API reads jobs from SQLite (except `/api/jobs/:id/onchain` and `/api/verify` and policy
routes which read chain or refresh projections).

## 6. Indexer flow (`backend/src/indexer.ts`)

1. Started by `server.ts` only when `hasLiveDeployment` is true; non-blocking, single
   in-process loop polling every 5000 ms (`startIndexer(chain, store, escrowId, policyId)`).
2. Reads the persisted cursor from `meta['indexer_cursor']`. On first run (no cursor) it
   starts `INDEXER_LOOKBACK_LEDGERS = 50` ledgers behind the latest ledger
   (`chain.getEvents` computes `max(1, latestLedger - 50)` when no cursor is given) and
   fetches up to `limit` (default 100) events per poll.
3. Calls Soroban RPC `getEvents` for the escrow and policy contract IDs; filters events to
   those contracts; maps contract events to `job_events` rows (kind, job_id, ledger,
   tx_hash, timestamp, data). Policy events have `job_id = NULL`.
4. Inserts each event with `INSERT OR IGNORE` on the unique `(tx_hash, kind, job_id)` key;
   persists the newest paging cursor to `meta` after processing (`setMeta('indexer_cursor')`),
   so a restart resumes from the last processed event without duplicates.
5. Poll failures are caught and logged; the loop continues (tests cover error tolerance and
   clean stop). There is no separate worker, queue, or backfill job beyond the first-run
   lookback window: events older than the initial window are not re-indexed if the DB is
   started fresh long after the transactions.

## 7. Receipt format, signing, and verification (`backend/src/receipts.ts`)

### 7.1 Escrow delivery receipt

Built at `POST /api/jobs/:id/deliver` when `payload` is supplied. Body fields in fixed
canonical order (no whitespace):

```
v: 1
network: "testnet" (config.network)
job_id: number
buyer: "G..."
seller: "G..."
amount: string (base units)
token: "C..."
spec_hash: 64-char hex
delivery_hash: sha256(payload) hex
delivered_at: unix seconds (int)
nonce: 32-char hex (16 random bytes)
```

- `canonical` = the fixed-order JSON serialization of the body fields.
- `receipt_hash` / `computeReceiptHash` = `sha256(canonical UTF-8 bytes)` hex; passed on-chain
  to escrow `deliver` together with `delivery_hash`.
- `signature` = base64 ed25519 signature by the seller key over the canonical body UTF-8
  bytes; `signer` = seller public key. The signature and signer are kept **outside** the
  signed body.
- `deliveryHash` = `sha256(payload UTF-8)` (in `receipts.ts`; SHA-256 hex).

Stored receipt JSON is the body plus `signature` and `signer` (13 keys), saved in
`deliverables.receipt_json` and linked from the `escrow:<id>:deliver` ledger row.

### 7.2 Escrow ledger rows

Every lifecycle action produces a row `id = escrow:<jobId>:<action>` (`create`, `fund`,
`deliver`, `approve`, `autoRelease`, `dispute`, `resolve`, `cancel`, `expire`). Non-deliver
rows are canonical summary records built deterministically from job data and tx hash, with
`verified: true` and no signature (`signature`/`signer` null). The deliver row carries
`payloadHash`, `receiptHash` (the seller-signed receipt hash when payload path used, else
on-chain receipt hash), `signature`, `signer`, `canonical`, `receiptJson`, `txHash`.

### 7.3 Verification checks

`verifyReceipt(receiptObject, { payload?, job? })` / `verifyReceiptJson(json, opts)` and
`POST /api/verify` return granular booleans:

- **Structure**: required fields present with correct types/lengths; malformed receipt or
  invalid JSON fails.
- **`signerIsSeller`**: `signer` matches `seller`.
- **`signatureValid`**: ed25519 signature verifies over canonical body with `signer`.
- **`payloadHashMatch`** (when `payload` supplied): `sha256(payload) === receipt.delivery_hash`.
- **`onChainDeliveryHashMatch`** (when job context supplied): receipt `delivery_hash` equals
  on-chain `delivery_hash`.
- **`onChainReceiptHashMatch`** (when job context supplied): computed receipt hash equals
  on-chain `receipt_hash`.
- **`jobBindingMatch`** (when job context supplied): `buyer`, `seller`, `amount`, `token`,
  `spec_hash` match the on-chain job.
- **`deliveredAtPlausible`** (when job context supplied): `delivered_at` within default 300 s
  tolerance of on-chain `delivered_at`.
- **`providedDeliveryHashMatch`** (`/api/verify`): matches optional request `deliveryHash`.
- **`onChainJobFound`** (`/api/verify`): on-chain `get_job` returned a job when `jobId` known.

`valid` is true only when all structural/signature/binding checks pass, any provided delivery
hash matches, and — when a job id is available (request or receipt) — an on-chain job was
found and checked. Without a job id, `valid` requires no job id context; `onChainChecked` is
false. Errors are returned as human-readable strings in `errors`.

### 7.4 x402 receipt

Canonical `X402ReceiptBody` fields (fixed order): `v: 1`, `network`, `kind: "x402"`,
`resource`, `payer`, `payee`, `amount`, `token`, `nonce`, `tx_hash`, `delivered_at`,
`payload_hash` (sha256 of the returned demo data JSON). Signed by the **seller** key
(`signX402Receipt`), `receipt_hash = sha256(canonical body)`. Stored in `receipts` as
`x402:<txHash>` with `canonical`, `receipt_json`, `signature`, `signer`, `verified: 1`.

## 8. x402 paywall flow (`backend/src/x402.ts`, `routes/x402.ts`, `agents/src/x402-demo.ts`)

Self-facilitated "exact" scheme; official facilitator not used.

```mermaid
sequenceDiagram
  participant Client
  participant API as Backend /api/x402
  participant DB as SQLite
  participant RPC as Soroban RPC
  participant Token as TUSD token contract

  Client->>API: GET /api/x402/data?symbol=BTC (no X-PAYMENT)
  API->>DB: insert x402_challenges (nonce, resource, amount, payTo, asset, network, expiresAt)
  API-->>Client: 402 PAYMENT_REQUIRED + challenge JSON + PAYMENT-REQUIRED header (base64 JSON)

  Note over Client,Token: Client pays off-band: real SEP-41 transfer(payer -> payTo, amount)<br/>In demo mode POST /api/x402/demo-pay does this with the buyer key
  Client->>Token: transfer(payer, payTo, 500000)
  Token-->>RPC: tx confirmed

  Client->>API: GET /api/x402/data with X-PAYMENT (base64 JSON {scheme, network, txHash, from, nonce})
  API->>DB: lookup challenge; reject unknown/used/expired/mismatch (402/409/400)
  API->>DB: reject reused txHash (409 X402_REPLAY)
  API->>RPC: getTransaction(txHash)
  RPC-->>API: status + invoke (contract=token, fn=transfer, from, to, amount)
  API->>API: verifyTransferTx(tx, challenge, payment, config)
  API->>DB: insert x402_payments (unique tx_hash), mark challenge used, insert receipt x402:<txHash>
  API-->>Client: 200 data + receipt JSON + X-PAYMENT-RESPONSE header (base64 signed receipt)

  Client->>API: replay same X-PAYMENT
  API-->>Client: 409 X402_REPLAY (challenge already used)
```

Challenge fields: `x402Version: 1`, `scheme: "exact"`, `network: "stellar:testnet"` (from
`x402Network(config)`), `asset` (token contract ID), `assetCode` (`TUSD`), `assetDecimals` (7),
`amount` (config `X402_PRICE`, default 500000 base units = 0.05 TUSD), `payTo` (configured
seller public key), `resource` (`/api/x402/data` or `X402_RESOURCE`), `description`, `nonce`
(32 hex chars), `expiresAt` (now + `X402_CHALLENGE_TTL`, default 600 s), `maxTimeoutSeconds`.

Payment header validation order in `handlePremiumRequest`:
1. Missing `X-PAYMENT` -> issue new challenge, 402 `PAYMENT_REQUIRED`.
2. Parse header (`parseXPaymentHeader`): must be base64 JSON with `scheme: "exact"`,
   matching network, 64-hex `txHash`, valid `from`, 32-hex `nonce`; failure -> 400
   `X402_BAD_PAYMENT`.
3. Challenge lookup: unknown -> 402 `X402_CHALLENGE_UNKNOWN`; used -> 409 `X402_REPLAY`;
   expired -> 402 `X402_CHALLENGE_EXPIRED`; resource/config mismatch (network, asset, payTo,
   amount) -> 400 `X402_RESOURCE_MISMATCH`/`X402_CHALLENGE_MISMATCH`.
4. Reused payment tx -> 409 `X402_REPLAY`.
5. Fetch tx via RPC `getTransaction`; `verifyTransferTx` checks tx success, token contract
   address, invoked function `transfer`, args `(from, to, amount)` matching payment/challenge
   and a supported invoke shape; any failure -> 402 with a specific code (e.g.
   `X402_TX_NOT_FOUND`, `X402_TX_FAILED`, `X402_TX_NO_INVOKE`, mismatch codes).
6. Only after verification succeeds: build deterministic demo data (`buildX402DemoData`,
   `symbol` query default `BTC`, includes `signal`), sign receipt, insert payment (unique
   `tx_hash`; race on insert returns 409 `X402_REPLAY`), mark challenge used
   (`used_at`), insert `x402:<txHash>` receipt row. Return 200 with data, `receipt`, `txHash`,
   `ledger`, `explorerUrl`, `receiptHash`, and `X-PAYMENT-RESPONSE` header.

`POST /api/x402/demo-pay` exists only in `assetMode === 'demo'` and performs step "Client pays
off-band" with the server's configured buyer key for the UI playground / demos; it does not
consume the challenge by itself (the subsequent paid GET does).

## 9. Frontend routes and pages

Hash-based routing via `frontend/src/lib/useHashRoute.ts` and `frontend/src/App.tsx`; Vite
dev server proxies `/api` to `http://127.0.0.1:8787` (override with `VITE_API_BASE`).

| Hash route | Component | What it does |
| --- | --- | --- |
| `#/` | `pages/Overview.tsx` | "TrustLayer control room": health/deployment cards (escrow/policy/token IDs, network, asset mode, indexer cursor, roles), live stats, module links, recent jobs, and the **Guided judge checklist** (7 numbered steps linking to Policies, Jobs, Verify, Receipts with `~3 minutes on testnet` badge). |
| `#/jobs` | `pages/Dashboard.tsx` | Jobs list with search/state filters, "New job" modal (`POST /api/jobs`: spec, amount, optional parties/window/deadline), spend-guardrail card (fetches buyer policy), per-job cards with state badges and tx links, auto-refresh. |
| `#/jobs/:id` | `pages/JobDetail.tsx` | Job header, lifecycle stepper (Created → Funded → Delivered → Disputed/Released/Refunded/Resolved/Cancelled), state-conditional action buttons (Fund, Deliver with payload textarea, Approve, Auto-release, Dispute with reason, Resolve with bps slider/number/presets, Cancel, Expire), receipts table with CSV download, typed event timeline, on-chain vs API snapshot, deliverable/receipt viewer. Actions call the corresponding `/api/jobs/:id/*` routes. |
| `#/policies` | `pages/Policies.tsx` | Buyer policy card (on-chain via `GET /api/policies/:agent`), edit caps & pause (`PUT /api/policies/:agent`, `POST .../pause`), dry-run simulator (`POST /api/policies/simulate`) with seller/amount presets and projected daily usage bar, allowlist editor (`GET`/`POST .../allowlist`), demo accounts card, "How funding checks work" explanation. |
| `#/receipts` | `pages/Receipts.tsx` | Receipts ledger table with kind filter tabs (all/escrow/x402), search box, summary cards (total, verified, escrow/x402 counts), row modal showing stored receipt JSON + Copy JSON, CSV download via `/api/receipts.csv`, links to jobs and verifier. |
| `#/verify` and `#/verify/job/:id` | `pages/Verify.tsx` | Receipt verifier: load a delivered job by id (`/api/jobs/:id/deliverable`), or paste payload/deliveryHash/receipt JSON; calls `POST /api/verify` and renders `Valid receipt` / `Invalid receipt` with granular pass/fail checks, hashes, errors, canonical output, and links. Also hosts the **x402 playground**: Request 402 challenge, Pay with demo buyer (`/api/x402/demo-pay`), Replay payment, showing HTTP status, headers, data/receipt. Pre-fills job id from `/verify/job/:id`. |
| unknown | placeholder | "Page not found" style placeholder. |

Shared UI: `Layout.tsx` (sidebar/mobile nav with Dashboard, Jobs, Policies, Receipts, Verify;
demo-mode banner from `/api/health`; health polling; toast provider), `components/ui.tsx`
(buttons, badges, cards, stat cards, tables, copy button, `TxLink`/`AddressLink` to
stellar.expert testnet), `lib/api.ts` typed client and `ApiError`, `lib/format.ts` unit
parsing/formatting and state labels, `lib/toast.tsx`.

## 10. Agent CLIs (`agents/src/`)

All agents talk to the same HTTP API (`API_BASE`, default `http://127.0.0.1:8787`) using small
fetch helpers in `common.ts`.

- **Buyer agent (`buyer.ts`, `npm run agent:buyer`)**: creates a job via `POST /api/jobs`,
  funds it (`POST /api/jobs/:id/fund`), polls `GET /api/jobs/:id` until the seller delivers
  (`Delivered`), fetches the job's receipts and locates `escrow:<id>:deliver`, verifies the
  signed receipt (signature + on-chain binding via the shared verification helpers), then
  approves (`POST /api/jobs/:id/approve`) to reach `Released`.
- **Seller agent (`seller.ts`, `npm run agent:seller`)**: polls `GET /api/jobs`, picks
  `Funded` jobs (matching its seller address/defaults), delivers the payload
  `TrustLayer delivery job <id>` via `POST /api/jobs/:id/deliver`, and verifies the returned
  seller-signed receipt.
- **x402 demo (`x402-demo.ts`, `npm run demo:x402`)**: requests an unpaid 402 challenge,
  performs a **real** SEP-41 TUSD transfer with `SorobanChain.transferToken('buyer', payTo,
  amount)` (using local backend config/keys), retries `GET /api/x402/data` with `X-PAYMENT`,
  checks HTTP 200 and verifies the signed `X-PAYMENT-RESPONSE` receipt, then replays the same
  header and expects 409 `X402_REPLAY`.
- `agents/test/` has 4 helper unit tests.

Scripts: `scripts/deploy.ts` documents/records the deployment manifest (CLI-driven deploy),
`scripts/seed.ts` drives the real HTTP API idempotently (sets buyer policy + allowlist, creates
`[seed:good]` job auto-released and `[seed:bad]` job disputed/refunded, skips existing markers,
re-asserts policy/allowlist), and `scripts/smoke-e2e.ts` verifies the seeded jobs via API and
independently on-chain (`SorobanChain.getJob`). `scripts/contracts.mjs` wraps contract
build/test; `scripts/ci.mjs` runs backend/agents/frontend/contract checks locally.

## 11. Security model and trust boundaries

What is actually enforced on-chain (contract trust boundaries):

- **Token custody and payouts**: escrow holds tokens and transfers via SEP-41 `transfer`;
  buyer, seller, and arbiter authorizations are checked with `require_auth()` on each
  transition. Payout splits are computed from `buyer_refund_bps` with floor division and sum
  to the escrow amount. Deadline and challenge-window rules prevent early expiry/release and
  define a race-free dispute cutoff (`dispute` allowed for `now < delivered_at + window`;
  `auto_release` from `now >= delivered_at + window`).
- **Policy contract integrity**: only the agent can call `record_spend`; only the recorded
  owner can mutate policy/pause/allowlist; rollover uses ledger time; caps of 0 mean
  unlimited; negative caps rejected.
- **Receipts/signatures**: delivery receipts are ed25519 signatures by the seller key over a
  canonical body; the delivery hash and receipt hash are committed on-chain in
  `deliver`. Verification checks signature, signer binding, payload hash, on-chain hashes,
  parties/amount/token/spec binding and timestamp plausibility.

Trust assumptions and web/off-chain boundaries:

- **Server-held role keys**: the backend signs as buyer, seller, arbiter, owner and deployer
  using keys from environment or the committed testnet-only demo key file. There is no
  wallet signature flow; anyone who can reach the API can trigger actions as those roles.
  This is deliberate for local demo/judging but not a production custody model.
- **No API authentication or rate limiting; CORS `*`**: every route (including policy
  mutations and `POST /api/x402/demo-pay`) is open to any caller that can reach the bound
  host/port. Default bind is `127.0.0.1`.
- **Policy enforcement is a backend preflight, not on-chain**: the escrow `fund()` hook is
  a stub and the deployed escrow has no policy-contract link (D-016). `POST /api/jobs/:id/fund`
  calls the real on-chain `check_spend` and fails closed before submitting `fund`, but there
  is a TOCTOU window (owner pause or rule change between preflight and fund tx), the hook
  would not enforce real rules anyway, and the backend never calls `record_spend`, so on-chain
  `spent_today` is not advanced by job funding (daily caps are effectively unexercised in the
  escrow flow; the simulator projects daily spend locally). Callers bypassing the API and
  invoking escrow directly would bypass policy checks entirely.
- **SQLite projection**: jobs, receipts, deliverables and policy/allowlist projections are
  local state; `GET /api/jobs/:id`, timelines, receipts and `/api/policies/:agent/allowlist`
  read SQLite, while `/api/jobs/:id/onchain`, policy reads/mutations, `/api/verify`, and
  `/api/x402` hit RPC. Loss/corruption of the DB loses off-chain deliverables, receipts and
  the indexer cursor; chain state remains authoritative and can be re-read/re-indexed within
  the lookback limits.
- **x402 self-facilitated verification**: payment is proven by inspecting the submitted tx
  via RPC (success + token contract + `transfer(from, to, amount)` invoke match) plus local
  single-use nonce/tx rows in SQLite. There is no official facilitator, signature delegation,
  or on-chain settlement contract; demo data is generated locally; replay protection lives
  in the app DB (fresh DB loses used-state). `demo-pay` lets the server spend from the demo
  buyer key for convenience.
- **Demo keys and token**: `backend/config/demo-keys.testnet.json` is committed with a
  testnet-only warning and matches the deployed testnet accounts. TUSD is a demo token with
  a faucet; never use any of this on mainnet or with real funds.
- **Indexer trust**: events are accepted from configured contract IDs with no independent
  re-verification beyond RPC response; dedupe key is `(tx_hash, kind, job_id)`; first-run
  lookback is 50 ledgers; single process only (no leader election if multiple backends share
  a DB).
- **Frontend**: the SPA displays API data and `stellar.expert` links; it has no wallet
  integration and no client-side secret handling.

## 12. Known limitations and doc drift

Honest limitations of the shipped build:

- Testnet-only prototype: demo TUSD token, committed throwaway keys, no hosted deployment
  (API and Vite dev server run locally). The backend does not serve the built frontend.
- Server-held keys for all roles; no auth, no rate limiting, open CORS; never expose publicly.
- On-chain policy link is not set on the deployed escrow (CLI `Option<Address>` issue, D-016);
  escrow `fund()` policy hook is a stub with synthetic defaults; backend fund preflight calls
  `check_spend` only, never `record_spend` (so on-chain daily-spend counters are not booked by
  the escrow flow, and daily caps can only trigger via `record_spend`/simulation, not normal
  funding). TOCTOU between preflight and `fund` tx.
- SQLite single-file projection with WAL; indexer runs in the API process only, polls every
  5 s, initial lookback 50 ledgers; events older than lookback or missed while down beyond
  the cursor window may be missed (no full backfill).
- x402 is a self-facilitated demo paywall (premium data is demo data; replay state is local
  SQLite; no official facilitator).
- `GET /api/policies/:agent/allowlist` returns the local SQLite projection, not a live
  on-chain allowlist enumeration (the contract has no enumerate view).
- `Expire` payout and `auto_release` are permissionless on-chain but signed by configured
  local keys through the backend helper.
- Frontend is a demo console without wallet signing; all actions use backend keys.
- No multi-arbiter quorum (single arbiter per job, per D-004); no appeal flow.
- No automated contract deployment script that fully wires `set_policy_contract` with the TS
  SDK; `deploy.ts` is CLI/manual oriented.

Documentation drift found while reading source (reported to the user; not fixed here because
this task only adds this document):

1. `README.md` "Architecture" diagram and "Explicitly not built yet" still say the frontend
   has no working pages / Jobs, Policies, Receipts, Verify are placeholders, and that
   `scripts/ci.mjs` and `scripts/contracts.mjs` are not implemented. In the repository, all
   five pages exist and are wired (see `docs/EVIDENCE.md` sections 13–16), and both scripts
   exist. `scripts/judge.mjs` (referenced by `npm run judge`) is genuinely missing.
2. `README.md` "Honest limitations" says UI pages beyond Overview are placeholders — stale for
   the same reason.
3. `README.md` / `DECISIONS.md` D-016 state that the backend performs full policy enforcement
   including `record_spend` (`"the backend performs full policy enforcement (record_spend)"`
   in D-016, and the escrow comment says spend booking is "handled by the backend when
   processing delivery"). In the code, the backend only calls `check_spend` as a preflight
   before `fund`; `record_spend` is never invoked anywhere in the backend, so on-chain
   `spent_today`/`total_spent` are not updated by the job flow and the escrow hook's synthetic
   policy (`paused=false`, caps `0`, `allowlist_only=false`) would not enforce real rules even
   if the link were set.
4. `README.md` "Current API endpoints" omits the newer routes that exist in code:
   `GET /api/jobs/:id/deliverable`, `GET /api/jobs/:id/onchain`, `POST /api/verify`,
   `GET /api/policies/:agent/allowlist`, and `POST /api/x402/demo-pay` (though the latter
   three are described in `docs/EVIDENCE.md` sections 14–15).
5. `README.md` says "Jobs, Policies, Receipts, Verify and Judge Mode pages" — there is no
   separate Judge Mode page; judge mode is a guided checklist card on the Overview page.
6. `README.md` test count says 113 backend tests (matches `docs/EVIDENCE.md` section 15) and
   4 agent helper tests; Rust test count in README says 29 escrow + 17 policy (46),
   consistent with `scripts/build-wasm.ps1` comments.
