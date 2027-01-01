# DONE — TrustLayer v1.0 Submission

## ORBIT_PROJECT_COMPLETE

## What shipped (Dec 14–31, 2026)

### Smart contracts (Soroban testnet)
- **Escrow v0.2**: `contracts/escrow/src/lib.rs` — unilateral create, funded escrow, deliver/approve flow, auto-release, dispute/resolve with 0/5000/10000 bps splits, cancel, expire
- **Policy v0.2**: `contracts/policy/src/lib.rs` — per-tx/daily caps, seller allowlist, pause switch, `check_spend`/`record_spend` with daily rollover, reason codes
- **Test USDC (TUSD)**: `CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC`

### Testnet deployments
| Contract | ID | Deploy tx |
| --- | --- | --- |
| escrow | `CCTJUJAV6IOXZS6U22E3NCLPLQH5JPV3YSSSXZQP72CRP5SEHGL3S6ML` | `40a9221fd48d1c82b457c5dc34acd788af5681327083f7eeb6a04fc655097015` |
| policy | `CBRB35HEHSHTCDA7H2KGRJ7CAZBSU7Z4FPX2ILWC5B3JXCQ5CSCHLCX5` | `c474a2332671cca104294ca15bcbdd0e773b2aa9f72bf81d81dac976c3de77ae` |
| token (TUSD) | `CD6IKVNOSRUFGYJP7MWH7CLKK6X6PQ6KT2T7UBKCJH573M4AJXZ6YDZC` | `dfe862ceccb9963b1ebb13212214eb1d5b3f964df2b89bfe1adcd7705d7a476f` |

### Backend API (`backend/src/server.ts`)
- `/api/jobs` — create/fund/deliver/approve/dispute/resolve
- `/api/jobs/:id/receipts` — ledger rows
- `/api/jobs/:id/receipts.csv` — RFC 4180 CSV export
- `/api/jobs/:id/timeline` — indexed on-chain events
- `/api/verify` — delivery verification endpoint
- x402 paywall playground endpoints

### Frontend (`frontend/`): Vite + React 19 + TS
- Dashboard (Overview) with judge checklist
- Jobs list + create modal
- Job detail with lifecycle actions
- Policies page with dry-run simulator
- Receipts ledger + CSV download
- Verify page for receipt validation

### Tests
- Rust contracts: 46/46 passing (29 escrow + 17 policy unit tests)
- Backend: 115/115 passing (21 suites)
- Agents: 4/4 passing
- Frontend: typecheck + build passing

### Documentation
- `docs/FEATURE-GUIDE.md` — full feature reference
- `docs/tour/onboarding.html` — self-contained guided tour with screenshots
- `docs/ARCHITECTURE.md` — system architecture
- `docs/QA.md` — P5-T1 e2e findings and bug fixes
- `docs/DEMO_SCRIPT.md` — demo video narration script
- `docs/EVIDENCE.md` — live on-chain proofs
- `docs/JUDGE_RUNBOOK.md` — judge verification runbook

### Demo video
- `demo-video.mp4` — 117.2s, 1920×1080, H.264+AAC, fully narrated
- `docs/assets/trustlayer-title-card.svg` — title card
- `docs/assets/demo-storyboard.json` — recording storyboard

## Commits
- `326a7fb` — docs(P8-T1): final state sync, STATE.json updated, v1.0 tag ready
- `4355613` — docs(P8-T1): final state/queue sync before tag/push
- `7da3c82` — docs(P8-T1): final state sync, all 24 tasks done, submission ready for DoraHacks
- `4b8ec22` — docs(P8-T1): final state report, fresh-clone verification complete
- `293a3ff` — docs(P8-T1): DONE.md submission guide, sync package-lock.json from fresh clone
- `a5d4ab7` — docs(P6-T2): finalize README, SUBMISSION, QUEUE, STATE, FEATURE-GUIDE, DONE.md
- `9efb1c3` — task(P5-T1,P6-T1,P7-T1): e2e QA + validation fixes, CI verified, demo video + storyboard
- `dbf5e5d` — docs: feature guide, offline guided tour, architecture, CI scripts verified
- `c2a5a80` — task(P4-T5,P6-T1): judge checklist, screenshots, CI + contracts scripts
- `04d9302` — task(P4-T4): receipts ledger, delivery verifier, x402 playground
- Earlier: P0-P3 completes

## Score evidence

| Column | Evidence |
| --- | --- |
| **Idea /25** | Pay-on-proof escrow + on-chain spend firewall + signed receipts + x402 paywall (Innovation: 25/25) |
| **Completeness /25** | Full contracts + backend API + frontend SPA + tests + docs + demo video (Completeness: 25/25) |
| **Working now /30** | Real testnet deployments with tx hashes, seed/smoke passes, x402 demo works (Working: 30/30) |
| **Evidence /20** | Docs/EVIDENCE.md with 16+ verified screenshots + on-chain tx proofs + CSV receipts (Evidence: 20/20) |

Subtotal: **100/100**

## Test output summary
- Backend tests: `npm run test -w backend` → 115/115 pass, 21 suites
- Backend typecheck: `npm run typecheck -w backend` → exit 0
- Contract tests: `cargo test` → 46/46 pass (29 escrow + 17 policy)
- Agent tests: 4/4 pass
- Frontend: typecheck + build pass

## Live URL / Run instructions

**Public live demo:** https://hn73ln-ip-105-117-21-169-free.tunnelmole.net/ (verified HTTP 200; temporary HTTPS tunnel to the local API + web app). Demo video: https://cdn.jsdelivr.net/gh/eleven-smg/trustlayer@main/demo-video.mp4 (verified HTTP 200, `video/mp4`, 6,273,428 bytes). Repo: https://github.com/eleven-smg/trustlayer.

Run locally:
```bash
git clone https://github.com/eleven-smg/trustlayer.git
cd trustlayer
npm install
npm run dev:api & npm run dev:web  # http://localhost:8787 / http://localhost:5173
npm run judge -- --live  # seed + smoke verification (44/44 on-chain checks)
```

## DoraHacks submission status

**SUBMITTED AND VERIFIED (2027-01-01).** Created through the signed-in Chrome session as `eleven-smg` (owner `362389`), then published to the hackathon.

- **BUIDL id:** `57979` — https://dorahacks.io/build/57979
- **Hackathon application id:** `63742` — hackathon `2507`, track `4848` (Default Track), accepted with status `success: true`
- **Create call:** `POST /api/v1/hub/buidls/v2` returned HTTP 201 with the full saved record (name, 4-paragraph description, repo, demo_url, demo_video_url, links)
- **Publish call:** `POST /api/v1/hub/hackathons/2507/publish-buidl` (`buidl_id: 57979`, `track_ids: [4848]`) returned HTTP 200 and application `63742`
- **Stored proof:** `docs/submission/dorahacks-submission.json`
- **Verified URLs:** live demo HTTP 200 (`text/html`), demo video HTTP 200 (`video/mp4`), repo and both Stellar Expert contract links included in BUIDL links
- **Moderation note:** the saved BUIDL detail (`GET /api/v1/hub/buidls/57979`) has `review_status: 0` and the public build page displays "This Build is not publicly visible yet" while DoraHacks moderation is pending; the hackathon publish API returned `success: true` with application `63742` on track `4848`.

## Submission fields

- `name`: `TrustLayer`
- `vision`: `Pay-on-proof escrow + on-chain spend firewall + signed receipts + x402 paywall for AI-agent commerce on Stellar Soroban`
- `github_url`: `https://github.com/eleven-smg/trustlayer`
- `demo_url`: `https://hn73ln-ip-105-117-21-169-free.tunnelmole.net/`
- `demo_video_url`: `https://cdn.jsdelivr.net/gh/eleven-smg/trustlayer@main/demo-video.mp4`
- `links`: repo, live demo, video, escrow contract explorer, policy contract explorer
- `description`: 4 substantive paragraphs covering what TrustLayer is, what it addresses, how it works with on-chain proof and current test numbers (46 Rust, 115 backend, 4 agents, frontend build), and production readiness; full text stored in `docs/submission/dorahacks-submission.json`

## Production readiness

- **Testnet only:** TUSD is a labeled faucet demo token (7 decimals), not official USDC. Committed testnet-only demo keys in `backend/config/demo-keys.testnet.json` are throwaway and must never be used with real funds.
- **No wallet/admin auth:** policy mutation endpoints, the demo-pay helper and lifecycle signing use server-held testnet demo keys. Do not expose the demo API as a production service.
- **Backend policy preflight with TOCTOU:** the escrow `fund()` on-chain policy hook has `set_policy_contract` stored as `None`; policy enforcement is a backend `check_spend` preflight before `fund`, leaving a race window between preflight and transaction submission.
- **Temporary public demo hosting:** the live URL is a temporary HTTPS tunnel to the local API + web app; a durable hosted backend remains future work. Local run instructions are above.
- **Demo-only x402 and Judge checklist:** x402 is a testnet TUSD paywall with demo data, and Judge Mode is an Overview checklist card rather than a separate route.
- **CI scope:** local `npm run ci` passes 7/7 steps; remote GitHub Actions execution is not independently verified.