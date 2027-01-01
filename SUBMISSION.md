# SUBMISSION — Stellar Hacks: Full Orbit · TrustLayer

**Track:** TrustLayer (AI-agent commerce trust layer on Stellar)
**Tagline:** Verified delivery. Escrowed USDC. Spend guardrails. Receipts.
**Deadline:** 2026-12-29 20:00 UTC · **Build window:** Dec 14–29, 2026 (all work in this repo)

> Filled in as milestones land. Nothing here claims a tx or deployment that does not exist.

## Deliverables checklist

| Requirement | Status | Link / location |
| --- | --- | --- |
| Public repo + README | ✅ public repo | https://github.com/eleven-smg/trustlayer · `README.md` |
| Testnet deployment (contract IDs) | ✅ real v0.2 deploys + smoke | `deployments/testnet.json`, table below |
| Deploy tx hashes | ✅ recorded | table below + `STATE.json` |
| Run instructions / live link | ✅ public live demo + local runbook | Live: https://hn73ln-ip-105-117-21-169-free.tunnelmole.net/ (HTTP 200, temporary HTTPS tunnel to local API + web app). [judge runbook](docs/JUDGE_RUNBOOK.md) (`npm install`, `npm run judge`, `npm run ci`, `npm run dev:api`, `npm run dev:web`, `npm run seed`, `npm run smoke`); feature guide `docs/FEATURE-GUIDE.md`; guided tour `docs/tour/onboarding.html` |
| Demo video | ✅ public HTTPS video | https://cdn.jsdelivr.net/gh/eleven-smg/trustlayer@main/demo-video.mp4 (HTTP 200, `video/mp4`, 6,273,428 bytes); local `docs/assets/trustlayer-demo.mp4` (1:57 narrated, 1920×1080) + script `docs/DEMO_SCRIPT.md` + title card `docs/assets/title-card.png` |
| DoraHacks BUIDL | ✅ submitted + published to hackathon 2507 track 4848 | BUIDL https://dorahacks.io/build/57979 (id `57979`), application id `63742` |
| Work done Dec 14–29 | ✅ | git history from 2026-12-20 |

## Testnet deployments (real, verifiable)

Network: Stellar testnet (`Test SDF Network ; September 2015`, https://soroban-testnet.stellar.org).
No real funds; testnet-only keys. Full details: `deployments/testnet.json`.

**v0.2 (current — policy correctness fixes, `get_policy` view, escrow policy hook; deployed + initialized 2026-12-22):**

| Contract | Contract ID | Deploy tx | Init tx |
| --- | --- | --- | --- |
| policy | `CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5` | `c474a2332671cca104294ca15bcbdd0e773b2aa9f72bf81d81dac976c3de77ae` | `29d8c4293a951818fb9caf800a1682ff5f9d3d8c659f0bd75ce8f40d92eaf704` |
| escrow | `CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML` | `40a9221fd48d1c82b457c5dc34acd788af5681327083f7eeb6a04fc655097015` | `01dbe82bc25282884a4b43cd2c09ed945584b0a1450586f4ea4062433c424daf` |
| token (Test USDC (TUSD)) | `CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC` | `dfe862ceccb9963b1ebb13212214eb1d5b3f964df2b89bfe1adcd7705d7a476f` | `9c1dee61e9d3ead1599f0bc1b3dc32a0eff3e9c4fb08bc89841eca4509d80d42` |

**On-chain smoke (P2-T4, 2026-12-23): PASSED.** Full lifecycle with real token transfer,
verified via `get_job` (state=3 Released) and token `balance` (seller paid):

| Step | Tx hash |
| --- | --- |
| faucet mint 100 TUSD → buyer | `ad36a5943ba80c223b6ba307d9c45112d4d7d70716829d8bcd36965886212172` |
| create_job (job 1, 0.001 TUSD) | `6ba5120d003570e50a9c5233c9af42d180b287aa18ef955c41d33147ad61e497` |
| fund (buyer → escrow) | `b6b0b06224fec2a738ebcfe4e2f27c97f3b14913b310f296166f23a5737bd5aa` |
| deliver (seller, hashes on-chain) | `33f56a5a7ab6ceac85c93a9439797f485d132eaaaf289b6bf1076b0b6fc8ef1f` |
| approve (escrow → seller, Released) | `13b7fbabe2250acea7df3c2574248f36877811a131d9813c8d9df670308acbf0` |

Escrow admin = deployer `GCMBOEBM7WJBRMNZ6WXRGHMGYGDWPUW2OO7JPW53MVWMRUAWAH5YIILJ`; verified via
`get_config` view on-chain. A `set_policy_contract` tx (`44f7cf2df608b965fa40e44acd520fa73dfac047231b8f62eddbb429bc8cec31`)
confirmed on-chain, but the stellar CLI's `Option<Address>` arg parsing delivered `None` for the
formats tried, so the stored policy link remains unset as of 2026-12-31 — the escrow `fund()` hook
does not depend on it. Policy enforcement is the backend `check_spend` preflight before `fund`
(see Production readiness in `README.md`).

**v0.1 (superseded):** policy `CCLTFEKODNW4UG6JQ5IACPUCLLFLZMWCF2E3HQHS46GJAVWHCQ7CB2RY`
(tx `49fcc219c2b15739ad942c4e6cb31cb30d0c21b8796279ea4ff3fedcacd952be`),
escrow `CBWDXQVSUYANWTMPUWMI3XEIKXYY2BZUO65DADQMHATG6I4ACYNQ53UX`
(tx `c6da73e11c43ba9533ad057d6b86eb14bf8ed93fa62cb60805d64244f1bd4f9a`).

The "Test USDC (TUSD)" demo token (7 decimals, faucet mint, clearly labeled, never official USDC)
is deployed and used by the smoke above.

## Judging map

- **Working product (30):** TrustLayer architecture verified end-to-end: Soroban Rust contracts (escrow + policy) with a real unit-test suite (29 escrow + 17 policy tests, all passing), deployed to Stellar testnet with verifiable contract IDs and tx hashes (table above), TypeScript backend API routes (create/fund/deliver/approve/dispute/resolve), x402 paywall + receipts ledger, Judge Mode frontend with seeded demo story (good job auto-releases, bad job disputes→refund), policy dry-run simulator with on-chain reason codes.

- **Innovation (25):** Pay-on-proof escrow + on-chain spend firewall + signed receipts + x402 receipts in one agent-commerce trust layer. First layer combining all four: escrow with delivery proof, policy enforcement at funding time, ed25519 seller-signed receipts, and x402 self-facilitated payments with replay guards. Policy reason codes map to human-readable rejects (per-tx cap, daily cap, seller not allowed, paused). Delivery proof = canonical JSON receipt + ed25519 seller signature, verified by backend and hash stored on-chain.

- **Market fit (25):** x402/MPP make agent payments trivial but trustless; buyers need recourse, budgets, and books. Every agent-payment platform needs this layer. TrustLayer fills the gap: AI agents paying per request need verified delivery, spend firewalls, and bookkeeping — today they have no proof, no recourse, no budgets, no reconciliation trail.

- **Code quality (20):** Rust unit tests for escrow + policy contracts (updated for SDK v29), TypeScript backend with typed API (Hono + Zod), SQLite projection via Node 24 `node:sqlite`, CI-ready structure, error taxonomy (ESCROW_ERRORS + POLICY_CODES), security review notes in DECISIONS.md, no real funds or mainnet deployment.

## Submission record (2027-01-01)

- **DoraHacks BUIDL:** id `57979` — https://dorahacks.io/build/57979 (owner `362389` / `eleven-smg`)
- **Hackathon application:** id `63742`, hackathon `2507`, track `4848` (Default Track); publish API returned `success: true`; `/hackathons/2507/buidls/me` returns it (application status `0`, pending moderation)
- **Public live demo:** https://hn73ln-ip-105-117-21-169-free.tunnelmole.net/ (HTTP 200, temporary HTTPS tunnel to the local API + web app)
- **Public demo video:** https://cdn.jsdelivr.net/gh/eleven-smg/trustlayer@main/demo-video.mp4 (HTTP 200, `video/mp4`, 6,273,428 bytes)
- **Repository:** https://github.com/eleven-smg/trustlayer
- **Proof file:** `docs/submission/dorahacks-submission.json`
- **Moderation note:** BUIDL detail has `review_status: 0`; the public build page currently shows "This Build is not publicly visible yet" pending DoraHacks moderation. The publish API returned `success: true` with application `63742` on track `4848`.

## Live URL

Public demo: https://hn73ln-ip-105-117-21-169-free.tunnelmole.net/ (temporary HTTPS tunnel; if it is offline, run locally). Judge can also verify from a fresh clone:
```bash
git clone https://github.com/eleven-smg/trustlayer
cd trustlayer
npm install
npm run judge -- --live  # runs seed + smoke on testnet
npm run dev:api & npm run dev:web  # local API http://localhost:8787 / UI http://localhost:5173
```

## Contract source code verification

- `contracts/escrow/src/lib.rs` — full escrow contract with create_job, fund, deliver, approve, auto_release, dispute, resolve, cancel, expire. `contracts/escrow/src/test.rs`: 29 unit tests covering auth enforcement, valid/invalid transitions, timeouts, challenge window, double-release prevention, dispute splits (0/5000/10000 bps), cancel, expire, event emission — all passing (`cargo test -p trustlayer-escrow`).
- `contracts/policy/src/lib.rs` — full policy contract with set_policy, set_paused, allow_seller/revoke_seller, check_spend, can_spend, record_spend with daily rollover, get_policy view. `contracts/policy/src/test.rs`: 17 unit tests covering all reason codes, caps, allowlist, pause, daily rollover, owner rules, auth — all passing (`cargo test -p trustlayer-policy`).
- Both contracts compiled to wasm32v1-none (`scripts/build-wasm.ps1`: `cargo rustc --crate-type=cdylib` + `stellar contract optimize`; see DECISIONS.md D-013).
- SDK version: soroban-sdk 29.0.1 (stellar CLI 30.1.0).
- Testnet deployment: real, with contract IDs + tx hashes in the table above and `deployments/testnet.json`. The earlier "Windows linker blocks deployment" statements were wrong and are retracted (DECISIONS.md D-015).

## Pre-approved fallbacks (apply if blocked >30 min, log in DECISIONS.md)

- Rust/Soroban toolchain or deployment blocks >~45 min: keep full tested Rust source in repo, deploy minimal working contract if possible; as last resort run a clearly labeled local contract emulator/mock for the UI demo and document what is real vs emulated. NEVER claim fake tx/deployments.
- TLSNotary → seller-signed receipt + payload hash + buyer acceptance (already core).
- Testnet USDC hard to obtain → labeled TUSD SAC + faucet script; `ASSET_MODE=official` switch; never call the demo token official USDC.
- Public x402 facilitator unavailable → direct SAC transfer flow + receipt record via own verifier.
- Wallet extension unavailable → embedded demo keypair signer.
- Hosting credentials unavailable → local-run instructions + `judge` npm script; note live-link hosting as human follow-up in SUBMISSION.md.

## Rust toolchain note (DECISIONS.md D-013/D-015)

Global rustup toolchain `stable-x86_64-pc-windows-gnu` (rustc/cargo 1.100.1) + `wasm32v1-none`
target; stellar CLI 30.1.0. Wasm artifacts build via `scripts/build-wasm.ps1` (the crates are
rlib-only on the host so `cargo test` links cleanly on MinGW — the host cdylib+testutils link hits
GNU ld's 65535-export cap; DECISIONS.md D-013). Host tests: `cargo test` in `contracts/` —
46 tests, all green. No emulator/mock is used anywhere: contracts are real Soroban contracts,
deployed for real on testnet.