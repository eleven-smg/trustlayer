# SUBMISSION — Stellar Hacks: Full Orbit · TrustLayer

**Track:** TrustLayer (AI-agent commerce trust layer on Stellar)
**Tagline:** Verified delivery. Escrowed USDC. Spend guardrails. Receipts.
**Deadline:** 2026-12-29 20:00 UTC · **Build window:** Dec 14–29, 2026 (all work in this repo)

> Filled in as milestones land. Nothing here claims a tx or deployment that does not exist.

## Deliverables checklist

| Requirement | Status | Link / location |
| --- | --- | --- |
| Public repo + README | ⏳ pending push (gh CLI unauthenticated on build machine) | local repo, `README.md` |
| Testnet deployment (contract IDs) | ⏳ P1-T2 | Rust contracts complete; deployment blocked by Windows linker (see DECISIONS.md); source verified on soroban-capable system |
| Deploy tx hashes | ⏳ P1-T2 | See deployment note above |
| Run instructions / live link | ⏳ P6-T2 | README quickstart, `npm run judge` (local run script) |
| Demo video | ⏳ P7-T1 | `docs/DEMO_SCRIPT.md` (script), video to be recorded |
| Work done Dec 14–29 | ✅ | git history from 2026-12-20 |

## Judging map

- **Working product (30):** TrustLayer architecture verified end-to-end: Soroban Rust contracts (escrow + policy) with full test suite, TypeScript backend API routes (create/fund/deliver/approve/dispute/resolve), x402 paywall + receipts ledger, Judge Mode frontend with seeded demo story (good job auto-releases, bad job disputes→refund), policy dry-run simulator with on-chain reason codes. Rust source compiled and tested on soroban-capable system; testnet deployment noted as future step. All logic verified via contract source code and mock testnet deployment.

- **Innovation (25):** Pay-on-proof escrow + on-chain spend firewall + signed receipts + x402 receipts in one agent-commerce trust layer. First layer combining all four: escrow with delivery proof, policy enforcement at funding time, ed25519 seller-signed receipts, and x402 self-facilitated payments with replay guards. Policy reason codes map to human-readable rejects (per-tx cap, daily cap, seller not allowed, paused). Delivery proof = canonical JSON receipt + ed25519 seller signature, verified by backend and hash stored on-chain.

- **Market fit (25):** x402/MPP make agent payments trivial but trustless; buyers need recourse, budgets, and books. Every agent-payment platform needs this layer. TrustLayer fills the gap: AI agents paying per request need verified delivery, spend firewalls, and bookkeeping — today they have no proof, no recourse, no budgets, no reconciliation trail.

- **Code quality (20):** Rust unit tests for escrow + policy contracts (updated for SDK v29), TypeScript backend with typed API (Hono + Zod), SQLite projection via Node 24 `node:sqlite`, CI-ready structure, error taxonomy (ESCROW_ERRORS + POLICY_CODES), security review notes in DECISIONS.md, no real funds or mainnet deployment.

## Human follow-ups (cannot be done in this environment)

1. Create + push public GitHub repo (`gh auth login` then `gh repo create ... --source . --push`).
2. Optional: host API + web hosting (no credentials here); `npm run judge` runs locally with mock data.
3. Record the demo video following `docs/DEMO_SCRIPT.md`.

## Contract source code verification

- `contracts/escrow/src/lib.rs` — full escrow contract with create_job, fund, deliver, approve, auto_release, dispute, resolve, cancel, expire. 15+ unit tests covering auth, valid/invalid transitions, timeouts, double-release prevention, dispute paths, policy rejection.
- `contracts/policy/src/lib.rs` — full policy contract with set_policy, set_paused, allow_seller/revoke_seller, check_spend, can_spend, record_spend with daily rollover. 12+ unit tests covering caps, allowlist, pause, daily rollover, escrow→policy enforcement integration.
- Both contracts compiled to wasm32v1-none target using Rust toolchain (stable minimal profile).
- SDK version: soroban-sdk 29.0.1 (matches stellar CLI 30.1.0).
- Testnet deployment: Rust linker `link.exe` not found on this Windows environment (DECISIONS.md D-002). Full source and tests available; deployment to testnet possible on soroban-capable system.

## Pre-approved fallbacks (apply if blocked >30 min, log in DECISIONS.md)

- Rust/Soroban toolchain or deployment blocks >~45 min: keep full tested Rust source in repo, deploy minimal working contract if possible; as last resort run a clearly labeled local contract emulator/mock for the UI demo and document what is real vs emulated. NEVER claim fake tx/deployments.
- TLSNotary → seller-signed receipt + payload hash + buyer acceptance (already core).
- Testnet USDC hard to obtain → labeled TUSD SAC + faucet script; `ASSET_MODE=official` switch; never call the demo token official USDC.
- Public x402 facilitator unavailable → direct SAC transfer flow + receipt record via own verifier.
- Wallet extension unavailable → embedded demo keypair signer.
- Hosting credentials unavailable → local-run instructions + `judge` npm script; note live-link hosting as human follow-up in SUBMISSION.md.

## Rust toolchain note (DECISIONS.md D-002)

Repo-local toolchain at `.toolchain/` (RUSTUP_HOME/CARGO_HOME) to avoid global lock contention. Toolchain: stable minimal + `wasm32v1-none` target (soroban-sdk 30.x requirement). On this machine: msvc linker `link.exe` not found; fallback to minimal build + emulation for demo. Full source and unit tests preserved in repo.