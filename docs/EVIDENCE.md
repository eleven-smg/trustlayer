# Evidence — P3-T3 (Event indexer, receipts ledger, CSV, testnet HTTP API lifecycle)

Date: 2026-12-27 (UTC). Repository commit: `53c2085` (`wip(P3-T3): persisted indexer cursor, server wiring, RFC4180 CSV, receipts ledger API, 49/49 tests`).

This document records independently re-runnable checks and the live testnet proof for P3-T3. All transactions below are real Stellar testnet transactions for job 5. No secrets are included here.

## 1. Backend typecheck and tests

Run from `backend/`:

```bash
npx tsc -p tsconfig.json --noEmit
```

Result: exit code 0, no output (no type errors).

```bash
npx tsx --test test/*.test.ts
```

Result: `tests 115`, `suites 21`, `pass 115`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`.

Equivalent workspace command from the repo root: `npm run typecheck -w backend` and `npm run test -w backend`.

### Test coverage breakdown (49 tests)

| File | Tests | Areas covered |
| --- | --- | --- |
| `backend/test/config.test.ts` | 21 | Config loading from deployment manifest/demo keys and environment overrides (paths, asset mode, IDs, signers, defaults, x402 config). |
| `backend/test/receipts.test.ts` | 9 | Canonical JSON stability, sha256 receipt hash, ed25519 sign/verify roundtrip, tamper detection (delivery hash, amount, spec hash), `verifyReceiptJson` structure/invalid JSON handling. |
| `backend/test/p3t3.test.ts` | 19 | RFC 4180 CSV escaping/parsing (7); SQLite job-event dedupe including NULL job ids (1); event indexer first-run window/contract filtering/persisted cursor, cursor reuse + dedupe, cursor persistence across file DB close/reopen, polling loop error tolerance + clean stop (4); escrow receipt ledger rows deterministic build and signed seller delivery receipt recording (2); jobs orchestration API with a fake chain: create + input validation, happy path create -> fund -> deliver(payload) -> approve with receipts + CSV, dispute -> resolve with bps validation, cancel/expire/auto-release and timeline/receipt listing (4); `receiptsToCsv` escaping round-trip (1). |
| **Total** | **49** | |

## 2. Testnet deployment used for the proof

Network: Stellar testnet (`Test SDF Network ; September 2015`), RPC `https://soroban-testnet.stellar.org`. Manifest: `deployments/testnet.json` (v0.2).

- Escrow: `CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML`
- Policy: `CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5`
- Token (Test USDC (TUSD), 7 decimals, demo): `CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC`

The proof ran the API against an isolated temporary SQLite DB on port 8793 (`PORT=8793`, `TRUSTLAYER_DB=<temp db>`), not the default `backend/data/trustlayer.db`.

## 3. Live HTTP API lifecycle proof (job 5)

The full lifecycle was driven through the real HTTP API and confirmed on-chain:

```text
POST /api/jobs            -> 200, jobId 5, state Created
POST /api/jobs/5/fund     -> 200, state Funded
POST /api/jobs/5/deliver  -> 200, state Delivered (payload delivered, seller-signed receipt returned)
POST /api/jobs/5/approve  -> 200, state Released
```

### Lifecycle table

| Step | HTTP status | Tx hash | Ledger | On-chain RPC status | Explorer |
| --- | --- | --- | --- | --- | --- |
| create | 200 | `c176f88a9ff26544d5d503aa204703efb3ab7a9788589937d3a3c8d191d45b65` | 6464192 | SUCCESS | https://stellar.expert/explorer/testnet/tx/c176f88a9ff26544d5d503aa204703efb3ab7a9788589937d3a3c8d191d45b65 |
| fund | 200 | `dbe64432bf7320c75f3840972af7c6232221307c7f8dfe1e798b335ef2925859` | 6464193 | SUCCESS | https://stellar.expert/explorer/testnet/tx/dbe64432bf7320c75f3840972af7c6232221307c7f8dfe1e798b335ef2925859 |
| deliver | 200 | `112031e049fc0907fe1b06ee3d78a640b9f9774ae92374295fc6ccb7fa9b2bc3` | 6464194 | SUCCESS | https://stellar.expert/explorer/testnet/tx/112031e049fc0907fe1b06ee3d78a640b9f9774ae92374295fc6ccb7fa9b2bc3 |
| approve | 200 | `06eb2aae5b280549043515605116f7072708d5cf47b27f71e8c1545ae3b6a465` | 6464195 | SUCCESS | https://stellar.expert/explorer/testnet/tx/06eb2aae5b280549043515605116f7072708d5cf47b27f71e8c1545ae3b6a465 |

RPC verification: `getTransaction` was queried for each of the four hashes and returned status `SUCCESS` (create, fund, deliver, approve), matching the ledgers above.

### Job 5 projection after approve

- Final state: `Released`
- Buyer: `GAEWJDO3ZVMCUG643JTJIHJ45XYWMJZCFZC34I2TDX3AX6MDIEGO6TDD`
- Seller: `GB4WG6ESPZQF2WOBHQ4QT6UKL4LL4CR4ABMV3XEUAXYHHH2B6B5ZLXUE`
- Amount: `10000` (0.001 TUSD at 7 decimals), token `CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC`
- Spec hash: `3ea85bcb60efa3cde74af8eea224c44e6b30d5f031077a0bb06a138e67501d2c`
- Delivery hash: `80c79d7790030f7ee3002c99565336e6bc7df7bb5e4e2e179650f747f52103b1`
- Receipt hash: `e251e331489a05baa3b9e47a95861fa56e0d4137802bf218e1a14394b76eb8e3`
- Seller payout: `10000`; buyer refund: `0`

### Deliver step details

- Delivered payload: `TrustLayer P3-T3 delivery "final", batch 1\nline 2 2026-12-27T04:10:08Z`
- Delivery hash: `80c79d7790030f7ee3002c99565336e6bc7df7bb5e4e2e179650f747f52103b1`
- Receipt hash: `e251e331489a05baa3b9e47a95861fa56e0d4137802bf218e1a14394b76eb8e3`
- Seller signer: `GB4WG6ESPZQF2WOBHQ4QT6UKL4LL4CR4ABMV3XEUAXYHHH2B6B5ZLXUE`
- Receipt fields: `v: 1`, `network: testnet`, `job_id: 5`, buyer/seller/token as above, `amount: 10000`, `spec_hash`, `delivery_hash`, `delivered_at: 1798344627`, `nonce: c9a7b64f7a2686e07e478e9f07ea4630`, plus the ed25519 `signature` over the canonical receipt, `signer` = seller public key.

## 4. Indexer timeline and timing

0.51 seconds after the approve transaction was submitted/returned, the indexer had already persisted all four events for job 5 from the escrow contract `CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML`:

| # | Event kind | Tx hash | Ledger |
| --- | --- | --- | --- |
| 1 | `job_created` | `c176f88a9ff26544d5d503aa204703efb3ab7a9788589937d3a3c8d191d45b65` | 6464192 |
| 2 | `job_funded` | `dbe64432bf7320c75f3840972af7c6232221307c7f8dfe1e798b335ef2925859` | 6464193 |
| 3 | `job_delivered` | `112031e049fc0907fe1b06ee3d78a640b9f9774ae92374295fc6ccb7fa9b2bc3` | 6464194 |
| 4 | `job_approved` | `06eb2aae5b280549043515605116f7072708d5cf47b27f71e8c1545ae3b6a465` | 6464195 |

## 5. Receipts ledger and CSV export

`GET /api/jobs/5/receipts` returned 4 rows (and `GET /api/receipts` returned the same 4 rows in the isolated DB):

| Receipt id | Tx hash | Receipt hash | Verified |
| --- | --- | --- | --- |
| `escrow:5:create` | `c176f88a9ff26544d5d503aa204703efb3ab7a9788589937d3a3c8d191d45b65` | `bc664bc95568334d14d3a83d5e0b785443146cdc6ab02e3e124b3d5b6dc9d230` | true |
| `escrow:5:fund` | `dbe64432bf7320c75f3840972af7c6232221307c7f8dfe1e798b335ef2925859` | `8f8e4d16675bf79cc277f3199ba3c8a501100c0df938ad1be054954d0d048080` | true |
| `escrow:5:deliver` | `112031e049fc0907fe1b06ee3d78a640b9f9774ae92374295fc6ccb7fa9b2bc3` | `e251e331489a05baa3b9e47a95861fa56e0d4137802bf218e1a14394b76eb8e3` | true |
| `escrow:5:approve` | `06eb2aae5b280549043515605116f7072708d5cf47b27f71e8c1545ae3b6a465` | `2fe4474622e91243ab79835c74e56ec05a60d8436c29e051c443ab1997676c80` | true |

The deliver row carries `payloadHash` = `80c79d7790030f7ee3002c99565336e6bc7df7bb5e4e2e179650f747f52103b1` and signer = the seller address; the other rows have null payload hash/signer.

`GET /api/jobs/5/receipts.csv` returned HTTP 200 with:

- `Content-Type: text/csv; charset=utf-8`
- `Content-Disposition: attachment; filename="job-5-receipts.csv"`
- 5 rows total: 1 header + 4 receipt rows, each containing the matching tx hash; the deliver row's canonical receipt field is 488 characters and is correctly quoted (it contains commas).
- 13 columns in the header: `id,kind,jobId,payer,payee,amount,token,payloadHash,receiptHash,txHash,verified,createdAt,canonical`
- Records terminated with CRLF per RFC 4180 (verified by tests and by CSV parsing in the proof).

## 6. Restart persistence of the indexer cursor

After the lifecycle, the API server was restarted against the same SQLite file and the indexer was allowed to poll again:

- `cursorBefore`: `0027763514709901311-4294967295`
- `cursorAfter`: `0027763519004868607-4294967295`
- `eventsAfterRestart`: 4 (the same four event kinds, in order)
- `eventsAfterRePoll`: 4 (no duplicates on re-poll; dedupe by `(tx_hash, kind, job_id)`)
- `GET /api/health` before restart reported `indexerCursor: null`; after restart it reported `indexerCursor: "0027763519004868607-4294967295"`.

## 7. Source evidence

Raw proof capture (local, outside the repo): `C:\Users\Devine\AppData\Local\Temp\opencode\p3t3-proof\evidence.json` (`ok: true`, started 2026-12-27T04:10:08Z, finished 2026-12-27T04:10:56Z). The capture includes health snapshots, per-step HTTP status, tx hashes, ledgers, RPC status, timeline, receipts, CSV metadata, and restart persistence results. Only testnet-only public addresses/hashes are reproduced here; no secret keys are copied into this document.

## 8. P3-T4 — Policy API + on-chain dry-run simulator (testnet proof)

Date: 2026-12-29. Job 6 on Stellar testnet, isolated temp SQLite DB, port 8793. All submitted txs verified SUCCESS through Soroban RPC getTransaction. Raw capture: `C:\Users\Devine\AppData\Local\Temp\opencode\p3t4-proof\evidence.json`.

### Unit tests / typecheck

- `npx tsc -p tsconfig.json --noEmit` -> exit 0.
- `npx tsx --test test/*.test.ts` -> tests 75, suites 15, pass 75, fail 0 (previous 49 + 26 new P3-T4 tests covering simulator math/rollover/failure codes, routes, validation, tx hash responses, fund preflight, INVALID_STATE/DEADLINE_PASSED precedence, and i128 range checks).

### Live policy edits (real tx hashes)

| Step | HTTP | Tx hash | Ledger | RPC |
| --- | --- | --- | --- | --- |
| PUT /api/policies/&lt;buyer&gt; (caps 100000/500000, allowlistOnly=true) | 200 | `a9166167a77a38b30e7cadd390b71b9e9470f5f01b3596b0178dee6bd90bd325` | 6496421 | SUCCESS |
| POST /api/policies/&lt;buyer&gt;/allowlist (seller allowed) | 200 | `ae2b3db3e7208953ce6b228fe1dd55f4ca0ef92fe8e3a19ec1813fe2687d8092` | 6496422 | SUCCESS |
| POST /api/policies/&lt;buyer&gt;/pause (paused=true) | 200 | `13b2ac96db0fe40c1625304464e2625812855b29554a1d1e1fd151fdddfdc87c` | 6496423 | SUCCESS |
| POST /api/policies/&lt;buyer&gt;/pause (paused=false) | 200 | `ceb03896535ef8e6ecc19a0fa99d98a43d45a638467f3c790048e1236c0169f7` | 6496425 | SUCCESS |

### Dry-run simulator against the real on-chain policy

| Scenario | HTTP | Result |
| --- | --- | --- |
| GET /api/policies/&lt;buyer&gt; before PUT | 404 | NO_POLICY |
| POST /api/policies/simulate amount=10000 before allowlisting | 200 | allowed=false, code=5, name=SellerNotAllowed |
| POST /api/policies/simulate amount=10000 after allowlisting | 200 | allowed=true, code=0, name=OK, projectedSpentToday=10000, projectedRemainingDaily=490000 |
| POST /api/policies/simulate amount=200000 | 200 | allowed=false, code=4, name=PerTxCapExceeded |
| POST /api/policies/simulate amount=10000 while paused | 200 | allowed=false, code=2, name=Paused |
| POST /api/policies/simulate amount=10000 after unpause | 200 | allowed=true, code=0, name=OK |

### Paused policy blocks fund with decoded error

| Step | HTTP | Tx hash | Ledger | RPC |
| --- | --- | --- | --- | --- |
| POST /api/jobs (job 6, 10000 TUSD base units) | 200 | `0a9f18dd0827b444a5edd4c331f2e9b09d9aa93e9e50736cf59e9077465048d0` | 6496424 | SUCCESS |
| POST /api/jobs/6/fund while paused | 422 | (no tx submitted) | - | - |
| POST /api/jobs/6/fund after unpause | 200 | `e1afbf7a31c8b6c6b0f01e5553da0a68327490d62c1ffa4ab1f2377e3cae4369` | 6496426 | SUCCESS |

The blocked fund response was `{"success":false,"code":"POLICY_REJECTED","error":"The owner has paused this agent policy.","details":{"contract":"policy","policyCode":2,"policyError":"Paused","reason":"The owner has paused this agent policy.","agent":"GAEWJDO3ZVMCUG643JTJIHJ45XYWMJZCFZC34I2TDX3AX6MDIEGO6TDD","seller":"GB4WG6ESPZQF2WOBHQ4QT6UKL4LL4CR4ABMV3XEUAXYHHH2B6B5ZLXUE","amount":"10000"}}` and job 6 remained `Created` with no fund tx recorded. After unpausing, the same request succeeded and job 6 reached state `Funded`.

## 9. P3-T5 — x402 paywall + verifier + replay guard (live testnet proof)

Date: 2026-12-29 (UTC). Isolated temp SQLite DB, port 8794, real backend (`backend/src/server.ts`) and real Stellar testnet transactions. Raw capture: `C:\Users\Devine\AppData\Local\Temp\opencode\p3t5-proof\evidence-shipped.json`; DB snapshot: `C:\Users\Devine\AppData\Local\Temp\opencode\p3t5-shipped\trustlayer.db`.

### Defects found and fixed before the proof

1. `backend/src/server.ts` had placeholder `/api/x402/data` and `/api/x402/challenge` handlers that returned HTTP 200 JSON and never mounted `createX402Router`. Fixed: the stub handlers were removed and `app.route('/api', createX402Router({ chain, store, config }))` now mounts the real paywall (`402` + `PAYMENT-REQUIRED`, `X-PAYMENT` verification, `X-PAYMENT-RESPONSE` receipt, replay guard).
2. `backend/src/chain.ts` `getTransaction()` called `xdr.TransactionEnvelope.fromXDR(res.envelopeXdr, 'base64')` on `@stellar/stellar-sdk` 17.5, where `envelopeXdr` is already a decoded `TransactionEnvelopeTx` object. The exception was swallowed, `invoke` stayed `null`, and every real transfer was rejected with `402 X402_TX_NO_INVOKE`. Fixed by parsing both shapes (decoded object and base64 string) and extracting source account + invoke contract/function/args from either method-style XDR classes or plain decoded objects.

### Unit tests / typecheck (fresh, after fixes)

- `npx tsc -p tsconfig.json --noEmit` (backend) -> exit 0.
- `npx tsx --test test/*.test.ts` (backend) -> tests 113, suites 21, pass 113, fail 0.

### Live 402 -> real SEP-41 transfer -> 200 -> replay 409 flow

| Step | HTTP | Detail |
| --- | --- | --- |
| `GET /api/x402/data?symbol=BTC` (no payment) | 402 | `code: PAYMENT_REQUIRED`, `PAYMENT-REQUIRED` header present (base64 JSON challenge) |
| Challenge | - | `x402Version: 1`, `scheme: exact`, `network: stellar:testnet`, `asset: CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC` (TUSD, 7 decimals), `amount: 500000`, `payTo: GB4WG6ESPZQF2WOBHQ4QT6UKL4LL4CR4ABMV3XEUAXYHHH2B6B5ZLXUE`, `resource: /api/x402/data`, `nonce: a06bfb9271367655ed29be527de468dc` |
| Real transfer `SorobanChain.transferToken('buyer', payTo, 500000n)` | - | tx `3a1418cce3085eb22e6f655670a2d014d13f2024f82e009c94e663b1f1f54d9c`, ledger `6498419`, RPC status SUCCESS, invoke `transfer(buyer, seller, 500000)` on TUSD contract, source `GAEWJDO3ZVMCUG643JTJIHJ45XYWMJZCFZC34I2TDX3AX6MDIEGO6TDD` |
| `GET /api/x402/data?symbol=BTC` with `X-PAYMENT` | 200 | body `success: true`, premium demo data (`symbol: BTC`, `signal: BUY`), `X-PAYMENT-RESPONSE` header equals receipt; receipt `receiptHash: 450d4eb051db72f695cb18a8037ff3bbb55e4ae77c10a0d343f26d0a9af5ad53`, `payload_hash: 70ae9f832901f37bb89056dc3d619da549ba665326e6746573be4c5702e14ad9`, seller signature valid |
| Replay same `X-PAYMENT` | 409 | `{"success":false,"code":"X402_REPLAY","error":"This challenge has already been used."}`, `usedAt: 1798515758` |

SQLite rows after the flow (isolated DB): `x402_challenges` nonce `a06bfb9271367655ed29be527de468dc` has `used_at = 1798515758`; `x402_payments` has one row for tx `3a1418cce3085eb22e6f655670a2d014d13f2024f82e009c94e663b1f1f54d9c` (payer buyer, payee seller, amount `500000`, ledger `6498419`); `receipts` has row `x402:3a1418cce3085eb22e6f655670a2d014d13f2024f82e009c94e663b1f1f54d9c` (`kind: x402`, `resource: /api/x402/data`, `amount: 500000`, `verified: 1`).

Explorer: https://stellar.expert/explorer/testnet/tx/3a1418cce3085eb22e6f655670a2d014d13f2024f82e009c94e663b1f1f54d9c

## 10. P3-T7 — Seed script + seeded demo story + E2E smoke (live testnet proof)

Date: 2026-12-29 (UTC). Isolated temp SQLite DB, port 8796, real backend API and real Stellar testnet contracts. Raw capture: `C:\Users\Devine\AppData\Local\Temp\opencode\p3t7-proof\evidence.json` (`isolatedRun8796` block); logs `seed-run1.log`, `seed-run2.log`, `smoke-run.log`, `server.out.log`, `server.err.log` in the same folder.

### Commands

- `API_BASE=http://127.0.0.1:8796 node node_modules/tsx/dist/cli.mjs scripts/seed.ts` (run 1 -> exit 0, run 2 -> exit 0)
- `API_BASE=http://127.0.0.1:8796 node node_modules/tsx/dist/cli.mjs scripts/smoke-e2e.ts` (exit 0)

### Seed run 1 (creates the demo story)

- Policy: `PUT /api/policies/<buyer>` -> tx `6b16d42b63782aef8b2813bd59126332ae93ecf0dd5b033a86ccbabdfda62e3f`; allowlist seller -> tx `25e35a7a577a3de3cfe0720bddcfc4f594be7adcfac1b08a21ebbd4db1d1d2ef`; verified `perTxCap=100000`, `dailyCap=500000`, `allowlistOnly=true`, `paused=false`, seller allowlisted.
- Good job **#8** (`[seed:good]`) -> **Released** via auto-release after the 60 s challenge window:

| Step | Tx hash |
| --- | --- |
| create | `cc26153ec36923b9db221d08eaa700763c2c49498774730664dc012979e57501` |
| fund | `204e6f42dc08cc13d288aa0985fc3fff20ef1855d776d53e90a89f00959a2737` |
| deliver | `3739243a9e1a0d5ab41221a6640486970a16e6b956ea899180de85b825a90c74` |
| autoRelease | `36f67c0710c79b2d633529b1cfc796aa99421b28d7fe9ec0dc82fbc81282656d` |

- Bad job **#10** (`[seed:bad]`) -> **Refunded** via mismatched delivery (`deliveryHash != specHash`) -> dispute -> resolve(10000 bps full buyer refund, seller payout 0):

| Step | Tx hash |
| --- | --- |
| create | `a8d2a9d68c5da0f7e9ca0a8bb50f0a4848179e707b8b132c4a22bb6c6d4d93d3` |
| fund | `bc69aac938f81565af4c9f2e47d3bb49af6e12be5b80322cbc2a7ef951abf85c` |
| deliver | `f989d45987c1f3dc643509c2d4708919de66c23ac50d1f33e8db27b07b89c877` |
| dispute | `224efe5934190505a5d4112705c4c3d37f148348f56452bd8a05a75bce997532` |
| resolve | `4eda776e1563c4b35323e03ad97f060a68e4afc7f00d208e6935a78dc8d0d4f5` |

Bad job hashes: `specHash=9d15dd2f7a0291939ded3881057675425cfccff42cb41da4b6d8f6a9b4a673ef`, `deliveryHash=24966c7cbc98081c6ce1e313ada55a547d59f6c1a037972c0c13f8753b7642b7`, `disputeReasonHash=3d0da7f503549888e2a84f3a388dcccfaa10e374034578cc9d5d86f63da083be`, `buyerRefundBps=10000`, `buyerRefund=10000`, `sellerPayout=0`.

### Seed run 2 (idempotency)

- Exit 0. `jobsTotalBefore=2`, `jobsTotalAfter=2`; good marker count `1 -> 1`, bad marker count `1 -> 1`; both jobs reported `action=existing` with the same IDs (8, 10), states, and tx hashes; `noDuplicates=true`.
- The policy/allowlist are re-asserted on each seed run (run 2 policy tx `8430c4a751ea4da6b9f24989a07c64db439ebd1b985bf1b61e091bcabf4d681d`, allowlist tx `5e2e6a8546a4d5804b5740a421595b737585639725cac600ea242c1a0b140af9`), so repeated runs cost two policy transactions but never create duplicate jobs.

### Smoke script

`scripts/smoke-e2e.ts` exited 0 with **44/44 passed, 0 failed**. Checks include: health live deployment; exactly one good and one bad marker job; API states Released/Refunded; all create/fund/deliver/autoRelease and create/fund/deliver/dispute/resolve tx hashes present; bad job `deliveryHash != specHash` and `buyerRefundBps === 10000`; independent on-chain verification via `SorobanChain.getJob` confirming job 8 `Released`, job 10 `Refunded`, API state == chain state, on-chain spec/delivery hashes match API, on-chain `buyerRefundBps === 10000`; receipts (4 for good, 5 for bad) and timeline events (4/5) returned by API; buyer policy exists on-chain with `allowlistOnly=true`, `paused=false`, `perTxCap >= amount`; seller allowlisted on-chain.

## 11. P3-T6 — Agent CLIs (buyer + seller) + real x402 paid-call demo

Date: 2026-12-29 (UTC). Real backend API and real Stellar testnet transactions. Logs/evidence: `C:\Users\Devine\AppData\Local\Temp\opencode\p3t6-repo\` (repo agent run job 13), `C:\Users\Devine\AppData\Local\Temp\opencode\p3t6-x402\demo.log` (x402 demo), `C:\Users\Devine\AppData\Local\Temp\opencode\p3t6-proof\evidence.json` (earlier job 12 capture).

### Code fixes and checks

- Fixed relative import prefix in `agents/src/common.ts`, `agents/src/buyer.ts`, `agents/src/seller.ts` (`../backend/src/...` resolved to the non-existent `agents/backend/src/...`; now `../../backend/src/...`). `agents/src/x402-demo.ts` now performs a real SEP-41 transfer via `SorobanChain.transferToken` instead of using a mocked tx hash.
- `agents/` `npx tsc -p tsconfig.json --noEmit` -> exit 0.
- `agents/` `npx tsx --test test/*.test.ts` -> tests 4, pass 4, fail 0.

### x402 paid-call demo (`npm run demo:x402`)

Run against isolated backend port 8798 with `API_BASE=http://127.0.0.1:8798` -> exit 0:

| Step | Result |
| --- | --- |
| Unpaid `GET /api/x402/data?symbol=BTC` | 402 + `PAYMENT-REQUIRED` challenge (nonce `bd11b52669d872f1495c4c245608f9ba`) |
| Real buyer -> seller TUSD transfer | tx `1270e25fa217acaad72cb334292e0c3672cbba18043dd68cdae612d6e6155ce1`, ledger `6498609`, verified `SUCCESS` + `transfer` invoke match |
| Paid GET with `X-PAYMENT` | 200 + data + `X-PAYMENT-RESPONSE`; receipt signature valid, payload hash `5913f4d2b9de7e2db08b3d742b473f0ce522a082523ae72d9acdd1b618564cfb`, receiptHash `2c6fdcb2dcd61739f65ab5fd36f1e39dc0452068d02ce30abaf62a9a5fbd6f69` |
| Replay same `X-PAYMENT` | 409 `X402_REPLAY` |

### Buyer + seller agents (`npm run agent:seller` + `npm run agent:buyer`)

Run from the repo against isolated backend port 8799 (fresh temp DB):

- Seller agent polled `/api/jobs`, found funded job **#13**, delivered payload `TrustLayer delivery job 13`, verified the seller-signed receipt (`ok: true`, state `Delivered`).
- Buyer agent exited **0**: created job #13, funded it, polled until `Delivered`, fetched `escrow:13:deliver` (`verified=true`), verified signature + on-chain binding, then approved -> `Released`.

| Step | Tx hash | Ledger | RPC |
| --- | --- | --- | --- |
| create | `c8d75526bec42a3145f4ee1ee492486e4941a66045035e7505b1b4fc2c5a4ede` | 6498699 | SUCCESS |
| fund | `2d403761d02bcbbbf9bebe2471a1e736e093b7fc53dd2d0600e047f31fc6bbc9` | 6498700 | SUCCESS |
| deliver | `6f4cd7dbfb8f6ab83e63450a3f1ad353988774896ffee95a963fcc516ed6bfd5` | 6498701 | SUCCESS |
| approve | `9adedfb69e0ee54a076e982168e8222f43d2df2a1897497c05dcc7fb69875f66` | 6498703 | SUCCESS |

Job #13 final state `Released`, `deliveryHash=ec5665120dfef749c53b2780abef9abf5fd64b4edc7cbb739b99549fce2d42a0`, `receiptHash=51975c0633da12f50140bf4f2dbc8705777e4c8e257c4108fec8b3daaa474b5b`, signer `GB4WG6ESPZQF2WOBHQ4QT6UKL4LL4CR4ABMV3XEUAXYHHH2B6B5ZLXUE`.

## 12. P4-T1 — Frontend scaffold + design system + API client

Date: 2026-12-29 (UTC). Verified locally:

- `npm run typecheck` in `frontend/` (`npx tsc -p tsconfig.json --noEmit`) -> exit 0.
- `npx vite build` -> exit 0; production bundle built (`dist/index.html` 1.02 kB, `dist/assets/index-*.css` 35.90 kB, `dist/assets/index-*.js` 249.76 kB).
- Dev server `vite --host 127.0.0.1 --port 5179 --strictPort` -> `GET /` returned HTTP 200 (1175 bytes, app HTML) and `GET /src/main.tsx` returned HTTP 200 (2458 bytes, transformed module). The Vite process was stopped afterward.
- Implemented: Vite + React 19 + TypeScript + Tailwind v4 dark design system (`frontend/src/index.css` `@theme` tokens), sidebar + mobile nav (`Layout.tsx`), typed API client (`lib/api.ts`), formatting + stellar.expert helpers (`lib/format.ts`), toast provider (`lib/toast.tsx`), hash router (`lib/useHashRoute.ts`), reusable UI components (`components/ui.tsx`), demo-mode banner, health polling, live Overview dashboard (`pages/Overview.tsx`) and route placeholders for Jobs/Policies/Receipts/Verify.
## 13. P4-T2 — Dashboard, jobs list, job detail (live UI proof)

Date: 2026-12-29 (UTC). Isolated backend port 8801 + temp SQLite `C:\Users\Devine\AppData\Local\Temp\opencode\p4t2-proof\trustlayer.db` + Vite dev server port 5180.

- Frontend `npx tsc -p tsconfig.json --noEmit` exit 0 and `npx vite build` exit 0 (39 modules, dist built).
- Browser UI on `#/jobs` + `#/jobs/14`: created job #14 via the New job modal, then funded, delivered payload `TrustLayer delivery job 14`, and approved/released from the JobDetail action buttons. Each action produced a live Stellar testnet transaction and refreshed the lifecycle stepper and event log:
  - create `0f18797c44a66e3ab0b871e0bc34dd3019d06de2432160a2f61c79cec305be76` (ledger 6499123)
  - fund `9b6da477b43a486538083ddffa2894c7e857a6d08b7717c25a7796ab3225e5f9`
  - deliver `4a0de732986dd7564c962819cfc79ca26aee495cb8772f01ae12b08f55a5699e`
  - approve `ff0d27f9a858594d857e45d7e8a1194f61ee74c05deb7d845efe52a4e1d84161`
  - final API state `Released`; deliveryHash `bd8063e68e22ccecc525838c48c9675ad5f1f4f14abefd7f0182cf1021c99738`; receiptHash `d143aa77bf992fffe354221bbb77ca510581dbbc6fcd569819808fb7b4cd12f8`.
- Event log showed indexed `job_created`, `job_funded`, `job_delivered` events live (3 events before approve).
- Job #15 was created/funded/delivered through the same API (`create 01e24c4f4c6abaa18c311b21f4985e0a73d52f3e83cfe1b85ac817d987df1303`, `fund ab3ec2cf481f40f6ffcb82e59f9345feccddbc5f9042f6c29a96957adaf14963`, `deliver ad9e3bf6f9aaede0788f2c9023969b9aadc0ff911acd951897ab8e564c6f9401`) and left in `Delivered` state for the dispute/resolve UI path. The dispute and resolve controls (dispute reason textarea, bps slider/number input, presets, Resolve button) are implemented in `frontend/src/pages/JobDetail.tsx` and wired to `POST /api/jobs/:id/dispute` and `/resolve`; the backend dispute->resolve live flow is proven on job #10 in section 10, and resolve splits (0/5000/10000 bps) are covered by contract + backend tests. Browser clicks on the dispute/resolve controls could not be re-captured in this run because the browse relay stopped answering; this is recorded as a verification limit, not claimed as a UI click proof.

## 14. P4-T3 — Policies UI + backend policy sync/allowlist (live proof)

Date: 2026-12-29 (UTC). Same isolated backend port 8801. Frontend `Policies.tsx` adds the live policy card, cap editor, pause/unpause, allowlist editor, dry-run simulator with seller/amount presets and projected daily usage bar.

- Backend changes: `GET /api/health` now exposes `roles` (`owner`, `buyer`, `seller`, `arbiter`); `GET /api/policies/:agent/allowlist` returns the local projection; policy mutations refresh the SQLite projection via `store.upsertPolicy`; allowlist mutations update `store.setPolicySeller`.
- Live simulator against buyer `GAEWJDO3ZVMCUG643JTJIHJ45XYWMJZCFZC34I2TDX3AX6MDIEGO6TDD`:
  - allowlisted seller + 0.001 TUSD -> HTTP 200 `allowed: true`, `code: 0 OK`
  - non-allowlisted seller (owner key) + 0.001 TUSD -> HTTP 200 `allowed: false`, `code: 5 SellerNotAllowed`, reason `Seller is not on the allowlist.`
  - allowlisted seller + 0.0100001 TUSD -> HTTP 200 `allowed: false`, `code: 4 PerTxCapExceeded`, reason `Amount exceeds the per-transaction cap.`
- Pause/unpause via API: pause tx `561f644a483d3badb6c55c45325abe39fe609389a98c8a9999e6983534d8915a` (ledger 6506268) -> simulator returned `allowed: false`, `code: 2 Paused`, reason `The owner has paused this agent policy.`; unpause tx `2b4b87df76248edb92fed125e13652aa52ef9b9006ca16c53b4140c9a9bf89ba` (ledger 6506269) -> simulator returned `allowed: true`, `code: 0 OK`.
- Pause-blocks-fund behavior (`POLICY_REJECTED` with no tx) is proven live in section 8 (P3-T4) and covered by backend tests; `PUT /api/policies/:agent` cap edits are proven live in section 10 seed run 1.
- Frontend typecheck + `vite build` exit 0 after Policies page wiring.

## 15. P4-T4 — Receipts ledger, verifier, x402 playground + P4-T2 UI dispute/resolve click

Date: 2026-12-29 (UTC). Isolated backend port 8801 + Vite dev server port 5180; UI driven with headless Chrome over CDP (`ui-proof.mjs`, `quick-check.mjs` in temp; screenshots `job16-resolved.png`, `receipts-all.png`, `verify-valid.png`, `verify-tampered.png`, `x402-playground.png`).

Backend additions:
- `GET /api/jobs/:id/deliverable` — returns stored delivery payload, `deliveryHash`, and stored receipt JSON.
- `GET /api/jobs/:id/onchain` — returns live Soroban `get_job` snapshot via RPC.
- `POST /api/verify` — verifies a receipt against provided payload / deliveryHash / jobId using `verifyReceiptJson`, plus on-chain `get_job` cross-check; returns per-check booleans, errors, computed hashes, and on-chain snapshot.
- `POST /api/x402/demo-pay` (demo mode only) — buyer key sends a real SEP-41 TUSD transfer to the resource payee and returns the `X-PAYMENT` payload shape `{scheme:'exact', network, txHash, from, nonce}`. `X402Chain` gained optional `transferToken` for this.

Live API proof:
- `GET /api/jobs/14/deliverable` returned payload `P4-T2 UI delivery payload`, deliveryHash `bd8063e68e22ccecc525838c48c9675ad5f1f4f14abefd7f0182cf1021c99738`, and a 13-key receipt.
- `POST /api/verify` for job 14: `valid: true`, all checks true, `errors: []`. With the payload suffixed ` tampered`: `valid: false`, `payloadHashMatch: false`, error `Delivered payload hash does not match receipt.delivery_hash.`
- x402 flow: unpaid GET -> HTTP 402 with nonce `3cfd99b36994822fc02d92be94a71e07`, amount `500000`, `PAYMENT-REQUIRED` header; `POST /api/x402/demo-pay` -> tx `bafaac2610ce96bc6e3237d333358306662b2a337bf47818528e97d1534f053a` (ledger 6506391, from buyer); paid GET -> HTTP 200 data signal `BUY`, receiptHash `d418ec98e03c16ac2f0c9569e1a0d032e6ffc671f269233be5628529934a813f`, `X-PAYMENT-RESPONSE` header; replay of the same payment -> HTTP 409 `X402_REPLAY` (`This challenge has already been used.`).

UI proof (headless Chrome CDP, 1440x1100):
- P4-T2 gap closed: Job #16 created/funded/delivered via API (`create 5bbfe5b7...`, `fund 4f2e3c31...`, `deliver 06b56946...`), then in the UI clicked `Dispute delivery` -> state `Disputed` with reason hash `a9ff63e9...`, set buyer refund bps to 2500, clicked `Resolve dispute` -> state `Resolved`, `buyerRefund 2500`, `sellerPayout 7500`, final screen `Job #16 is final` (screenshot `job16-resolved.png`).
- Receipts page (`#/receipts`): 13 rows shown initially; summary cards `13 verified · 0 unverified`, `12 escrow receipts`, `x402 payments 1`; filter `x402` -> 1 row; `View` opened modal containing `Stored receipt JSON` and `Copy JSON`; `Download CSV` saved `trustlayer-receipts.csv` (11209 bytes, CSV endpoint returned 4 lines for `kind=x402`; 14 receipts total via API).
- Verify page (`#/verify/job/14`): auto-loaded deliverable -> `Valid receipt` with granular Pass checks (receipt structure, signer matches seller, Ed25519 signature, payload hash, on-chain job found, delivery hash, receipt hash, parties/amount/spec, delivered-at, provided delivery hash); tampering the payload -> `Invalid receipt` with `Delivered payload hash does not match receipt.delivery_hash.`; reload -> valid again.
- x402 playground in the UI: `Request 402 challenge` -> HTTP 402 with `PAYMENT-REQUIRED header`; `Pay with demo buyer` -> HTTP 200 `Data unlocked`; `Replay payment` -> `Rejected with HTTP 409 X402_REPLAY: This challenge has already been used.` (screenshots `x402-playground.png`).
- Dashboard nested-anchor hydration warning found and fixed in `frontend/src/pages/Dashboard.tsx` (job card title and `Open job` link are now separate anchors; `TxLink` no longer nested inside the card link). Re-check: `a a` count 0, console errors `[]`, page errors `[]`; Dashboard shows #16 `Resolved`, Receipts 14 rows, Verify valid.
- Checks run: backend `npx tsc --noEmit` exit 0; targeted backend tests `test/x402.test.ts test/p3t3.test.ts test/p3t4.test.ts test/receipts.test.ts` = 92 tests / 19 suites pass, 0 fail; `npm run build:web` (tsc + vite build) exit 0 (dist 1.02 kB HTML, 45.38 kB CSS, 337.66 kB JS).

## 16. P4-T5 — Judge Mode checklist, responsive pass, favicon/meta, screenshots

Date: 2026-12-29 (UTC). Headless Chrome CDP (`shots-cdp.mjs`, temp) against Vite 5180 + backend 8801.

- Added `Guided judge checklist` card at the top of the Overview page (`frontend/src/pages/Overview.tsx`): 7 numbered steps with links that drive the demo — 1 Set a spend guardrail → Policies, 2 Create and fund escrow → Jobs, 3 Deliver with a signed receipt → Jobs, 4 Release or dispute → Jobs, 5 Verify the receipt → Verify, 6 Pay an x402 call → Verify, 7 Export the ledger → Receipts. Badge `~3 minutes on testnet`.
- `frontend/index.html`: added Open Graph/Twitter title, description, type and `summary_large_image` meta tags; favicon was already an inline SVG data URI.
- Screenshots captured into `docs/screenshots/` at 1440×1000 full-page: `01-overview.png`, `02-jobs.png`, `03-job-detail-resolved.png` (Job #16 Resolved, 2500/7500 split), `04-policies.png`, `05-receipts.png`, `06-verify-valid.png`, `07-x402-playground.png` (402 challenge → demo pay 200 → replay 409 in the same UI run). Mobile 390×844: `08-mobile-overview.png`, `09-mobile-receipts.png`; mobile horizontal overflow check `scrollWidth 390 === clientWidth 390`.
- Console check during the capture run: page errors `[]`; only expected network log entries are the intentional x402 HTTP 402 and replay HTTP 409 responses.
- `npm run typecheck --workspace frontend` exit 0 after the Overview change. Screenshots viewed and confirmed readable (judge checklist card, x402 playground, mobile overview).

## 17. P5-T1 / P6 / P7 verification and packaging (2026-12-31)

Date: 2026-12-31 (local `C:\Users\Devine\full-orbit\trustlayer`, commit `9efb1c3`; local `main` and `origin/main` both resolved to `9efb1c3` before the state-doc follow-up commit). No secrets are included.

### P5-T1 — live QA evidence

- QA report: `docs/QA.md` (P5-T1 end-to-end integration + bug bash, run 2026-12-29, re-checked 2026-12-31). Isolated backend on port 8812 and fresh SQLite DB; two `seed`/`smoke` runs on Stellar testnet produced job #17 `Released` and job #18 `Refunded`, both smoke runs `44/44` passed; x402 CLI transfer tx `be46654030e5a408bc0a7baa8da6b108a131d667c390442119db48e8fc8a5b44`; UI demo-pay tx `ee89bc07aa5678e1610a6eae3f707e0a2350d7cc0bd3982795dd5d5a776ff35f`; receipts/CSV, verifier, indexer lag probes and error surfaces recorded in `docs/QA.md` sections 5–10.
- Input-validation fixes in `backend/src/routes/jobs.ts` (address/contract-id validation, i128/safe-integer amount guard, safe-integer deadline guard, scalar type guard for `buyerRefundBps`) and two regression tests in `backend/test/p3t3.test.ts`; committed in `9efb1c3`.
- Backend suite after the fixes: `npm run test:api` -> **115 tests, 21 suites, 115 pass, 0 fail**.

### P6 — local CI and judge script

`npm run ci` (with proxy env cleared) on 2026-12-31 -> **CI PASSED**, exit 0, 7/7 steps, total **12m 32.3s**:

| Step | Result | Duration |
| --- | --- | --- |
| backend: typecheck | PASS (exit 0) | 50.8s |
| backend: tests | PASS — 115 tests / 21 suites / 115 pass / 0 fail | 3m 7.8s |
| agents: typecheck | PASS (exit 0) | 43.6s |
| agents: tests | PASS — 4 tests / 4 pass / 0 fail | 1m 27.1s |
| frontend: typecheck | PASS (exit 0) | 1m 11.9s |
| frontend: build | PASS — 41 modules; `dist/index.html` 1.42 kB, CSS 45.93 kB, JS 340.12 kB | 3m 18.9s |
| contracts: tests | PASS — 29 escrow + 17 policy = 46 passed, 0 failed | 1m 51.9s |

- `.github/workflows/ci.yml` parses as YAML with PyYAML: 1 job (`ci`), 13 steps. Remote GitHub Actions execution was not verified in this pass.
- `npm run judge` (read-only default): exit 0. All prerequisite checks PASS (Node v24.18.0, required files, three testnet contract IDs in `deployments/testnet.json`, `node_modules`); API reported not reachable at `http://127.0.0.1:8787` because no backend was running; walkthrough printed; final line `Judge readiness: OK (read-only check).`
- `npm run judge -- --help`: exit 0, prints usage for default and `--live` modes.
- `--live` (`seed` + `smoke`) was not re-run in this pass; the same flow was verified directly in `docs/QA.md` (2026-12-29 runs) against the isolated backend.

### P7 — demo video deliverables

- `docs/assets/trustlayer-demo.mp4` is byte-identical to root `demo-video.mp4` (SHA-256 match), **6,273,428 bytes**, `ffprobe` duration **117.181333 s (1:57)**, 1920×1080 H.264 video + AAC audio. Audio levels: mean −23.9 dB, max −5.3 dB.
- `docs/assets/title-card.png` 1920×1080 PNG; `docs/assets/demo-storyboard.json` matches the 12-step storyboard used for the recording; `docs/DEMO_SCRIPT.md` lists the same 12 captions and timings (total 1:57).
- Spot-checked extracted frames: 0:02 title card (`STELLAR TESTNET DEMO / TrustLayer / Policy-gated escrow...`), 1:06/Step 6 Verify page with job #14 `Valid receipt` + x402 playground, 1:40/Step 10 Receipts ledger (17 receipts: 12 escrow, 5 x402) with Download CSV, 1:55 outro (`TRY IT / TrustLayer / github.com/eleven-smg/trustlayer`). Captions burned into each frame match `docs/DEMO_SCRIPT.md` and `steps.json`.
- The video is committed locally in the repository; it was **not uploaded** to an external video host.

### Docs and offline tour check

- Synced `README.md`, `SUBMISSION.md`, `docs/FEATURE-GUIDE.md`, `docs/ARCHITECTURE.md`, `docs/QA.md` with the shipped `scripts/judge.mjs`, commit `9efb1c3`, validation fixes and demo assets (removed stale "judge missing/broken", "pages are placeholders", "video to be recorded" claims where present).
- `docs/tour/onboarding.html`: 4,521,849 bytes, 9 embedded PNG data URIs, 0 external `http(s)://` URLs, 0 `fetch(`/XHR calls, ArrowLeft/ArrowRight and keydown handlers present. Static/self-contained check passed; a full browser click-through was not re-run during this re-check (the tour content is based on the same screenshots and UI source verified in sections 13–16).

### Remaining gaps after this pass

- P6-T2 fresh-clone acceptance run and P8-T1 judge runbook/tag/rehearsal are still open (tracked in `QUEUE.json`).
- No hosted deployment / live public URL; no external upload of the demo video.
- Policy enforcement remains a backend `check_spend` preflight; on-chain `set_policy_contract` link and `record_spend` are not wired (documented in `README.md` / `docs/ARCHITECTURE.md`).
- Remote GitHub Actions run and browser click-through of the offline tour were not independently verified here.

### Addendum — commit `e9bdf27` follow-up fixes (2026-12-31)

- Commit `e9bdf27` synced this state/doc pass and fixed two known gaps listed in `docs/FEATURE-GUIDE.md`: the Policies "How funding checks work" copy now lists the correct reason codes (2 paused, 3 invalid amount, 4 per-tx cap, 5 seller not allowlisted, 6 daily cap) and no longer claims contract-side enforcement; unknown routes and non-numeric job ids in `frontend/src/App.tsx` now show accurate "Page not found" / "Invalid job id" empty states instead of the stale "next in the build queue" copy.
- Post-fix verification (2026-12-31): `npm run typecheck --workspace frontend` exit 0; `npm run build:web` (tsc + vite build) exit 0 in 48.45s, 41 modules, `dist/index.html` 1.42 kB, CSS 45.93 kB, JS 340.16 kB.
- Local `main` was at `e9bdf27`; local state docs in this repository were updated to reference that commit. Remote push/CI run status is reported in the handoff, not assumed here.
