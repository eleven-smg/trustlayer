# TrustLayer QA — P5-T1 end-to-end integration + bug bash

Date: 2026-12-29 (UTC), final QA re-check 2026-12-31. Repository: `C:\Users\Devine\full-orbit\trustlayer`. P5-T1 started from commit `04d9302`; commits `c2a5a80` and `dbf5e5d` (P4-T5/P6 docs, frontend and scripts) are also in history. The P5-T1 changes were committed in `9efb1c3` (`backend/src/routes/jobs.ts` validation fix, two regression tests in `backend/test/p3t3.test.ts` covering the new guards, `scripts/judge.mjs`, `docs/QA.md`, plus P6/P7 deliverables); P5-T1 itself made no commit before that packaging commit.

This run exercised the documented judge flow (`npm run seed` + `npm run smoke`) twice from a **fresh SQLite DB**, plus the x402 demo, receipts/CSV, indexer lag, policy simulator, verifier, and error surfaces, against the real Stellar testnet contracts in `deployments/testnet.json`.

## 1. Environment and isolated resources

| Item | Value |
| --- | --- |
| OS / shell | Windows, PowerShell |
| Node | v24.18.0 |
| Backend port | `8812` (isolated; the running `8801` backend and `5180` Vite server were not touched) |
| SQLite DB | `C:\Users\Devine\AppData\Local\Temp\opencode\p5t1-e2e\trustlayer.db` (fresh, isolated; `p4t2-proof` DB not touched) |
| Logs / evidence | `C:\Users\Devine\AppData\Local\Temp\opencode\p5t1-e2e\` |
| Network / deployment | Stellar testnet, `deployments/testnet.json` v0.2, committed `backend/config/demo-keys.testnet.json` (no ephemeral roles) |
| Escrow / policy / token | `CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML` / `CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5` / `CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC` |

**Environment caveat (important for judges):** this machine had `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` pointed at the local lingling tunnel (`http://127.0.0.1:47831`). With those variables inherited, outbound Soroban RPC calls from the backend/scripts were intermittently flaky (`[indexer] poll failed: fetch failed`, one smoke run failed with `Account not found`, and a `GET /api/policies/<buyer>` returned HTTP 500 once). Clearing the proxy variables for the test processes (`HTTP_PROXY=""`, `HTTPS_PROXY=""`, `ALL_PROXY=""`, `NO_PROXY="*"`) made the indexer and RPC reads stable; all results below after the restart use that environment. This is an environment/network issue, not a backend logic defect.

No secret keys are reproduced in this document.

## 2. Exact commands

From `C:\Users\Devine\full-orbit\trustlayer` (PowerShell):

```powershell
$dir = 'C:\Users\Devine\AppData\Local\Temp\opencode\p5t1-e2e'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

# Start the backend against the fresh isolated DB on port 8812
$env:PORT = '8812'; $env:HOST = '127.0.0.1'; $env:TRUSTLAYER_DB = "$dir\trustlayer.db"
$env:HTTP_PROXY = ''; $env:HTTPS_PROXY = ''; $env:ALL_PROXY = ''; $env:NO_PROXY = '*'
$p = Start-Process -FilePath 'node' `
  -ArgumentList 'node_modules/tsx/dist/cli.mjs','backend/src/server.ts' `
  -WorkingDirectory 'C:\Users\Devine\full-orbit\trustlayer' `
  -RedirectStandardOutput "$dir\server.out.log" -RedirectStandardError "$dir\server.err.log" `
  -PassThru -WindowStyle Hidden
$p.Id | Set-Content "$dir\server.pid"
Invoke-RestMethod http://127.0.0.1:8812/api/health

# Judge flow, run 1 and run 2
$env:API_BASE = 'http://127.0.0.1:8812'
node node_modules/tsx/dist/cli.mjs scripts/seed.ts        # equivalent: npm run seed
node node_modules/tsx/dist/cli.mjs scripts/smoke-e2e.ts   # equivalent: npm run smoke
node node_modules/tsx/dist/cli.mjs scripts/seed.ts
node node_modules/tsx/dist/cli.mjs scripts/smoke-e2e.ts

# x402 paid-call demo
node node_modules/tsx/dist/cli.mjs agents/src/x402-demo.ts  # equivalent: npm run demo:x402

# API probes (receipts/CSV, verify, error surfaces, indexer lag, x402 playground)
node "$dir\probe-api.mjs"
node "$dir\probe2.mjs"

# Backend verification
node node_modules/typescript/bin/tsc -p backend/tsconfig.json --noEmit
node node_modules/tsx/dist/cli.mjs --test backend/test/*.test.ts
```

`npm run seed` / `npm run smoke` invoke the same scripts via `tsx`; `node node_modules/tsx/dist/cli.mjs` was used directly to avoid `npx` proxy/registry latency. Startup log:

```text
Starting TrustLayer API on port 8812
Network: testnet
Asset mode: demo
Escrow: CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML
Policy: CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5
Event indexer started (poll interval 5000 ms)
```

`GET /api/health`: `status=ok`, `hasLiveDeployment=true`, `ephemeralRoles=[]`, roles owner/buyer/seller/arbiter matching the deployment manifest.

## 3. Judge flow — run 1 (fresh DB, seed creates the demo story)

`seed-run1.log` — exit **0**, timestamp `2026-12-29T17:47:42.992Z`.

- Policy: `PUT /api/policies/<buyer>` tx `af463cb86f42edb39d7a68af0f22445dc7e9e011c7d2bebf8e74964efcc89e68`; allowlist seller tx `3941c73fe6fff70578483bd540a24475ef73e06f99d39d6ad60fa44a9498f7b0`. Verified `perTxCap=100000`, `dailyCap=500000`, `allowlistOnly=true`, `paused=false`.
- Jobs before: `total=0 goodMarkers=0 badMarkers=0`.
- Good job **#17** (`[seed:good]`) → **Released** via auto-release after the 60 s challenge window (waited 70 s with 10 s margin):

| Step | Tx hash |
| --- | --- |
| create | `5e80a775686748989694b7fc7824ff7d21ce4a9bd484309321241c9838099e04` |
| fund | `749a5033aabc00cd4e4c68e3dbbf6bd102fc48dee9033f87e1f4f5b3b7df1e77` |
| deliver | `4bae426d6775c10592c9dafc5aa3b5c158d96f20cfb05302bbdc51001edbdff4` |
| autoRelease | `9d28b8795e9f7828f7544fc7a92ddbfcc2a2cb7eed32c088e65be3177620fec6` |

`specHash=25e53991f643e704b34bf0f95ea2d5e8905cbf001a02849e5ed3f4198b61d4be`, `deliveryHash=a41187f710276cfff0a9b9be98e9c6e48bfbd0725f711c50e5a4ad44fd5027a4`.

- Bad job **#18** (`[seed:bad]`) → **Refunded** via mismatched delivery → dispute → resolve(10000 bps):

| Step | Tx hash |
| --- | --- |
| create | `c0a8ff3f37f2a29b250c53f768ef6ee9ecb28214a98db89a89d58f832cec0589` |
| fund | `bf9c9d456c9630d0ce3ee7b62b907e883ee9e2bd5dfe079b6aa0aac3ebb006c8` |
| deliver | `bbfc63524c68f0f20fa891dd3d6cacb3e7299407a86b59111100bc03a38357e5` |
| dispute | `722c51e13e0adfd98cc57c1a077b86407fb387fdfe9ed077dedad00127204d71` |
| resolve | `a2df7a38a3e091628cf4f75570c5ca0eeca36839ee06c4d5764bcc55b8bd2d99` |

`specHash=9d15dd2f7a0291939ded3881057675425cfccff42cb41da4b6d8f6a9b4a673ef`, `deliveryHash=4fd3513a3d8a2b0a26442cfea5ce48e9f28d3199ee6304f6e7cae4aecd636b4f`, `disputeReasonHash=3d0da7f503549888e2a84f3a388dcccfaa10e374034578cc9d5d86f63da083be`, `buyerRefundBps=10000`, `buyerRefund=10000`, `sellerPayout=0`.

- Idempotency block of run 1: `jobsTotalBefore=0`, `jobsTotalAfter=2`, `goodMarkerCount 0 -> 1`, `badMarkerCount 0 -> 1`, `noDuplicates=true`.

`smoke-run1.log` — exit **0**, **44/44 passed, 0 failed** (includes API + independent on-chain `SorobanChain.getJob`/`getPolicy`/`isAllowed` checks: good #17 Released on-chain, bad #18 Refunded on-chain, API state == chain state, spec/delivery hashes match, `buyerRefundBps=10000` on-chain; good receipts=4/timeline events=4, bad receipts=5/timeline events=5; policy `allowlistOnly=true`, `paused=false`, `perTxCap=100000 >= 10000`; seller allowlisted on-chain).

## 4. Judge flow — run 2 (idempotency)

`seed-run2.log` — exit **0**, timestamp `2026-12-29T18:56:55.889Z`.

- Policy/allowlist re-asserted (two testnet txs, expected): set tx `3177065613d510922c0d1adcc2c4e64f279038280c8dca50a49a5f4987006549`, allowlist tx `4c6abd5ca50c3518545b6496453888bd987fb304e6b27778b998e2e6073b19fa`.
- `[good] found existing marker job id=17 state=Released` → `already Released — skipping`, `action=existing`.
- `[bad] found existing marker job id=18 state=Refunded` → `already Refunded — skipping`, `action=existing`.
- Same IDs (17, 18), states, hashes and tx maps as run 1.
- Idempotency block: `secondOrLaterRun=true`, `jobsTotalBefore=2`, `jobsTotalAfter=2`, `goodMarkerCountBefore=1`, `goodMarkerCountAfter=1`, `badMarkerCountBefore=1`, `badMarkerCountAfter=1`, `jobsTotalUnchanged=true`, `noDuplicates=true`.

`smoke-run2.log` — exit **0**, timestamp `2026-12-29T18:57:58.075Z`, **44/44 passed, 0 failed**.

## 5. Indexer lag measurement

Measured by creating a disposable job (`[qa:lag-probe]`, id **#19**) through `POST /api/jobs` and polling `GET /api/jobs/19/timeline` every 250 ms until the indexed event appeared, then cancelling it and polling for `job_cancelled`.

| Measurement | Result |
| --- | --- |
| Job #19 create tx | `b6df7bb114e9bc8c76d0a7b09b81b3f70691d818c33ff0f9ebd06d3a9f45e01c` (ledger 6509440), create response in 5949 ms |
| `job_created` indexed after create response | **543 ms** |
| `job_created` indexed after request start | 6492 ms (includes tx build/simulate/submit/confirm) |
| Job #19 cancel tx | `9cb5e4fcf57c12e9d88791925898e2b6cd3201897d4674b074490e8b1af75748` (ledger 6509441) |
| `job_cancelled` indexed after cancel response | **2194 ms** |
| Final job #19 state | `Cancelled`, tx keys `create`, `cancel` |

Both events landed inside the 5 s indexer poll interval; `GET /api/health` `indexerCursor` advanced (`0027957819030372351-4294967295` before probe → `0027957840505208831-4294967295` after). The server error log stayed empty (0 indexer failures) with the proxy env cleared.

## 6. Receipts and CSV

Probe results (`probe-api.json`):

- `GET /api/jobs/17/receipts` → HTTP 200, **4** rows (create, fund, deliver, autoRelease), all `verified=true`.
- `GET /api/jobs/18/receipts` → HTTP 200, **5** rows (create, fund, deliver, dispute, resolve), all `verified=true`.
- `GET /api/jobs/17/receipts.csv` → HTTP 200, `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="job-17-receipts.csv"`, CRLF line endings, **5 lines** (1 header + 4 rows). Header:
  `id,kind,jobId,payer,payee,amount,token,payloadHash,receiptHash,txHash,verified,createdAt,canonical`
  Row lengths 803/799/945/813 bytes (canonical JSON quoted by RFC 4180 escaping).
- `GET /api/receipts?kind=x402` → HTTP 200, 1 row `x402:be46654030e5a408bc0a7baa8da6b108a131d667c390442119db48e8fc8a5b44` (amount `500000`, `verified=true`) after the x402 demo.
- `GET /api/receipts.csv` → HTTP 200, `trustlayer-receipts.csv`, **11 lines** (header + 4 + 5 escrow + 1 x402).
- `GET /api/receipts.csv?kind=escrow` → 12 lines at probe time (header + 11 escrow rows incl. job #19/#20); `?kind=x402` → 2 lines (header + 1 row). Invalid `kind` returns HTTP 400 on both JSON and CSV routes.

## 7. x402 demo flow

### CLI: `npm run demo:x402` (`x402-demo.log`, exit 0)

| Step | Result |
| --- | --- |
| Unpaid `GET /api/x402/data?symbol=BTC` | HTTP **402** + `PAYMENT-REQUIRED` header; nonce `b32023088dc84f5684589a376c813bb7`; amount `500000`, payTo seller, asset TUSD, network `stellar:testnet` |
| Real SEP-41 transfer (buyer → seller, 500000 base units) | tx `be46654030e5a408bc0a7baa8da6b108a131d667c390442119db48e8fc8a5b44`, ledger **6509423** |
| Paid GET with `X-PAYMENT` | HTTP **200** + data + `X-PAYMENT-RESPONSE`; receipt signature valid, payload hash matches, receiptHash `0dbe95d6fa2e98575d331c71ba9eef82c0beffc476c6b54d3ae2a95a09a1e3a7` |
| Replay same `X-PAYMENT` | HTTP **409** `X402_REPLAY` |

Explorer: https://stellar.expert/explorer/testnet/tx/be46654030e5a408bc0a7baa8da6b108a131d667c390442119db48e8fc8a5b44

### UI playground API path (challenge → `POST /api/x402/demo-pay` → paid GET → replay)

Probe (`probe2.json`), symbol `ETH`:

- Challenge: HTTP 402, `PAYMENT-REQUIRED` present, nonce `68b7f531d2026a6d91cd9e56760e51df`.
- `POST /api/x402/demo-pay` → HTTP 200, tx `ee89bc07aa5678e1610a6eae3f707e0a2350d7cc0bd3982795dd5d5a776ff35f`, ledger **6509555**, `payment` object returned.
- Paid GET with base64 `X-PAYMENT` → HTTP 200, `X-PAYMENT-RESPONSE` present, `Access-Control-Expose-Headers: PAYMENT-REQUIRED, X-PAYMENT-RESPONSE`, data symbol `ETH`, receiptHash `251ddb30042864cc8fc4696f49a9507c9fc1e9071976edf191f83162c7f493e2`, signer seller.
- Replay → HTTP 409 `X402_REPLAY` (`This challenge has already been used.`).
- Bad demo-pay nonce → 400 `X402_BAD_NONCE`; unknown nonce → 404 `X402_CHALLENGE_UNKNOWN`.

## 8. Verifier / deliverable / on-chain snapshot

- `GET /api/jobs/17/deliverable` → 200, payload `TrustLayer seed good delivery: [seed:good] completed artifact for job 17`, `verifiedPayloadHash=true`, seller-signed receipt (signer `GB4WG6…LXUE`).
- `POST /api/verify` with job 17 payload + receipt → `valid: true`, `errors: []`, all checks true (`structureValid`, `signerIsSeller`, `signatureValid`, `payloadHashMatch`, `onChainDeliveryHashMatch`, `onChainReceiptHashMatch`, `jobBindingMatch`, `deliveredAtPlausible`, `onChainJobFound`), `computedReceiptHash=68fa6b2c11a1c1f4949dc0f5cdc754a40fe7514d27e9703fab02403c17d55c9b`, `onChainChecked=true`.
- Tampered payload (`payload + " tampered"`) → `valid: false`, error `Delivered payload hash does not match receipt.delivery_hash.`, `payloadHashMatch=false`.
- `receiptJson` only → `valid: true`, `jobId: 17`; invalid JSON → 200 `valid: false` with `Receipt is not valid JSON.`; missing receipt → 400; unknown jobId 999999 → 200 `valid: false` with `Job #999999 was not found on-chain.`
- `GET /api/jobs/17/onchain` → Released, on-chain deliveryHash matches API; `GET /api/jobs/18/onchain` → Refunded, `buyerRefundBps=10000`.
- `GET /api/jobs/19/deliverable` → 404 `NO_DELIVERABLE`.
- `GET /api/policies/<buyer>/allowlist` → 200, seller `GB4WG6…LXUE` `allowed=true`.

## 9. Error surfaces

`probe-api.out` / direct requests (after the fix below):

| Request | HTTP | Code / error |
| --- | --- | --- |
| `GET /api/jobs/999999` | 404 | `Job not found` |
| `GET /api/jobs/abc` | 400 | `Invalid job id` |
| `POST /api/jobs {}` | 400 | `amount is required (integer base units).` |
| `POST /api/jobs {"amount":"-5"}` | 400 | `amount must be greater than zero.` |
| `POST /api/jobs` bad buyer / bad token | 400 | `INVALID_ADDRESS` (`buyer must be a valid Stellar Ed25519 public key.` / `token must be a valid Stellar contract id.`) |
| `POST /api/jobs` amount > i128 max | 400 | `INVALID_AMOUNT` (`amount is outside the signed 128-bit integer range.`) |
| `POST /api/jobs` deadline `100000000000000000000` | 400 | `deadline is too large (must fit a safe integer unix timestamp).` |
| `POST /api/jobs/17/fund` (Released) | 409 | `INVALID_STATE` |
| `POST /api/jobs/17/deliver {}` (Released) | 422 | `CONTRACT_REJECTED` / `InvalidState` |
| `POST /api/jobs/18/resolve {"buyerRefundBps":10001}` or `true` | 400 | `buyerRefundBps must be an integer between 0 and 10000.` |
| `POST /api/jobs/18/dispute {}` | 400 | `reasonHash (64 hex) or reason string is required.` |
| `GET /api/policies/not-an-address` | 400 | `INVALID_ADDRESS` |
| `GET /api/policies/<arbiter>` (no policy) | 404 | `NO_POLICY` |
| `POST /api/policies/<buyer>/pause {"paused":"yes"}` | 400 | `INVALID_BOOLEAN` |
| `POST /api/policies/simulate` amount `0` | 200 | `allowed=false`, code `3` (contract zero/negative amount code) |
| `POST /api/policies/simulate` amount `10000` / `200000` | 200 | `allowed=true` code `0` `OK` / `allowed=false` code `4` `PerTxCapExceeded` |
| `GET /api/receipts?kind=bogus` | 400 | `kind must be "escrow" or "x402".` |
| `GET /api/nope` | 404 | (empty body from Hono catch-all) |
| `GET /api/x402/data` unpaid | 402 | `PAYMENT_REQUIRED` + `PAYMENT-REQUIRED` header |
| `GET /api/x402/data` with malformed `X-PAYMENT` | 400 | `X402_BAD_PAYMENT` (`Header value is not valid base64.`) |
| `GET /api/x402/data` with unknown nonce | 402 | `X402_CHALLENGE_UNKNOWN` |
| `POST /api/verify {}` | 400 | `receipt or receiptJson is required.` |

## 10. Bugs found and fixed

All fixes are in `backend/src/routes/jobs.ts` (minimal edits; no tests were modified):

1. **`POST /api/jobs` returned HTTP 500 for invalid addresses.** `buyer`, `seller`, `arbiter`, and `token` were passed straight into `Address.fromString`/`nativeToScVal`, so a malformed address threw `Unsupported address type: …` and surfaced as a 500. Fixed by validating with `parseAddress` / `parseContractAddress` (from `policy.ts`), returning 400 `INVALID_ADDRESS`:
   - import: `backend/src/routes/jobs.ts:29`
   - buyer/seller/arbiter: `backend/src/routes/jobs.ts:223-233`
   - token: `backend/src/routes/jobs.ts:235-238`
2. **`POST /api/jobs` returned HTTP 500 for amounts outside the i128 range or non-safe numeric amounts.** `BigInt(...)` succeeded for `2^127` and then `i128ScVal` threw `bigint value … for i128 out of range`. Fixed by rejecting non-safe integer numbers and amounts `> I128_MAX` with 400 `INVALID_AMOUNT`:
   - `backend/src/routes/jobs.ts:246-265` (safe-integer check ~250, `I128_MAX` check line 260)
3. **`POST /api/jobs` returned HTTP 500 for an oversized `deadline`.** Values above u64/safe-integer range passed the `Number.isFinite` check and threw inside `u64ScVal`. Fixed with a `Number.isSafeInteger(deadline)` guard returning 400:
   - `backend/src/routes/jobs.ts:272-275` (guard line 273)
4. **`POST /api/jobs/:id/resolve` accepted boolean `buyerRefundBps`.** `Number(true)` became `1`, so the request reached the chain and returned 422 `CONTRACT_REJECTED` instead of a 400 validation error. Fixed by accepting only number/string types before the integer range check:
   - `backend/src/routes/jobs.ts:662-664` (type guard line 663)

Proof of fixes (server restarted on port 8812 with the same DB, PID 6392):

- bad buyer → `400 {"success":false,"error":"buyer must be a valid Stellar Ed25519 public key.","code":"INVALID_ADDRESS",...}`
- bad token → `400 {"success":false,"error":"token must be a valid Stellar contract id.","code":"INVALID_ADDRESS",...}`
- amount `170141183460469231731687303715884105728` → `400 {"success":false,"code":"INVALID_AMOUNT","error":"amount is outside the signed 128-bit integer range."}`
- deadline `100000000000000000000` → `400 {"success":false,"error":"deadline is too large (must fit a safe integer unix timestamp)."}`
- resolve `true` → `400 {"success":false,"error":"buyerRefundBps must be an integer between 0 and 10000."}`
- valid create still works: job **#20** created (`dd0dbfa09e79c8820537374dea3641f3c347a927119828be92fb2d593a6b1c1a`, ledger 6509955) and cancelled (`582d99cfc69678f2a503892574e1490425db1e5606a1d672d56a04e5876e8968`, ledger 6509984).

Post-fix verification:

- `tsc -p backend/tsconfig.json --noEmit` → exit **0** (`backend-typecheck.log`).
- `tsc -p backend/tsconfig.json --noEmit` → exit **0** (re-checked 2026-12-31: `backend-typecheck-final.log`).
- `tsx --test backend/test/*.test.ts` → with the two regression tests added to `backend/test/p3t3.test.ts` in the working tree: **115 tests, 21 suites, 115 pass, 0 fail** (`backend-tests-final.log`). The run immediately after the fix, before those two tests were present: **113 tests, 21 suites, 113 pass, 0 fail** (`backend-tests-after-fix.log`, identical to the baseline `backend-tests.log`).
- Judge flow re-run after the fix: `seed-run3-postfix.log` exit **0** (`jobsTotalBefore=4`, `jobsTotalAfter=4`, good/bad marker counts `1 -> 1`, `secondOrLaterRun=true`, `noDuplicates=true`; policy/allowlist re-asserted with txs `2945440357bf6c8a207edf761d5bb32a953bd43eea3510c410fea484e34254ed` / `41980d47646cb9e4f83d3a85dda5b40099ce9bf1ac92fb72e25f5d8bcd643fe2`); `smoke-run3-postfix.log` exit **0**, **44/44 passed, 0 failed**.

No other defects were found in `scripts/seed.ts`, `scripts/smoke-e2e.ts`, the x402 routes, receipts/CSV, verifier, or indexer during this run. The earlier one-off smoke failure (`Account not found`) and indexer `fetch failed` messages were traced to the inherited proxy environment (section 1), not to source code.

## 11. Production readiness / notes

- The committed demo keys and TUSD token are testnet-only throwaway credentials; all transactions above are real Stellar testnet transactions with no real funds.
- `scripts/smoke-e2e.ts` performs independent on-chain verification using the local `deployments/testnet.json` and `backend/config/demo-keys.testnet.json`; it assumes the backend at `API_BASE` is running against the same deployment.
- `seeded` / `label` fields on jobs remain `false` / `null` (the schema has them, but no route or script populates them); the seeded story is identified by the `[seed:good]` / `[seed:bad]` spec markers.
- Policy mutation routes use the server-held owner key and are unauthenticated (existing demo limitation, documented in README/PROGRESS).
- `GET /api/jobs/17/fund` returns 409 `INVALID_STATE` while contract-rejected lifecycle actions (deliver/dispute/approve/auto-release/resolve) return 422 `CONTRACT_REJECTED`; both are non-2xx error surfaces, the difference reflects local pre-checks vs on-chain simulation.
- The local machine's lingling proxy environment must be cleared for backend/script RPC processes or RPC calls may intermittently fail (see section 1).
- `scripts/judge.mjs` (`npm run judge`) is committed (commit `9efb1c3`): default mode is a read-only prerequisite check and walkthrough; `npm run judge -- --live` runs `npm run seed` then `npm run smoke`. P5-T1 verified the documented judge flow directly via `npm run seed` + `npm run smoke`; on 2026-12-31 the read-only `npm run judge` (exit 0) and `npm run judge -- --help` (exit 0) were also executed (see `docs/EVIDENCE.md` section 17). `--live` was not re-executed during the 2026-12-31 re-check.

## 12. Log and evidence paths

All under `C:\Users\Devine\AppData\Local\Temp\opencode\p5t1-e2e\`:

- `server.out.log`, `server.err.log` (final run, PID 6392), `server-run1.*`, `server-run2.*`, `server.pid`
- `seed-run1.log`, `seed-run2.log`, `seed-run3-postfix.log`
- `smoke-run1.log`, `smoke-run2.log`, `smoke-run3-postfix.log` (plus `smoke-run1b.log`, the proxy-flake attempt)
- `x402-demo.log`
- `probe-api.mjs`, `probe-api.json`, `probe-api.out`
- `probe2.mjs`, `probe2.json`, `probe2.out`
- `backend-tests.log`, `backend-tests-after-fix.log`, `backend-tests-final.log`, `backend-typecheck.log`, `backend-typecheck-final.log`
- `trustlayer.db` (+ `-wal`/`-shm`) — isolated SQLite DB used for this run

The isolated backend from this task is no longer running: after the host restart on 2026-12-31, port 8812 has no listener (checked with `Get-NetTCPConnection -LocalPort 8812 -State Listen`). The saved PID file `server.pid` (6392) was later reused by a Windows process, so it was deliberately not killed.
