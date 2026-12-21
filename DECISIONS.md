# DECISIONS (ADR-lite, append-only)

## D-001 — Monorepo layout, no build tool explosion
`contracts/` (Rust workspace), `backend/` (Node 24 + Hono), `frontend/` (Vite React TS), `agents/`,
`scripts/`, `deployments/`, `docs/`. npm workspaces at root for one-command install.

## D-002 — Repo-local Rust toolchain
Use `RUSTUP_HOME=<repo>/.toolchain/rustup` and `CARGO_HOME=<repo>/.toolchain/cargo` for all rust
commands (documented in scripts + README) to avoid global lock contention on this machine.
Toolchain: stable minimal + `wasm32v1-none` (soroban-sdk 30.x requirement).

## D-003 — soroban-sdk 30.1.0
Matches `stellar` CLI 30.1.0 (protocol 25 era). Pinned in Cargo.toml. wasm target `wasm32v1-none`.

## D-004 — Single arbiter per job (not 2-of-3 quorum)
Spec allowed either. Single arbiter is simpler to demo and test end-to-end; quorum is BACKLOG.
Arbiter is set per job at creation, defaulting to the escrow admin.

## D-005 — Policy keyed by agent address; owner controls it
`Policy{owner, agent, ...}` with `owner` authorizing rule changes and `agent` authorizing
`record_spend`. Escrow's `fund()` calls `policy.record_spend(buyer, seller, amount)` when a policy
contract is configured, so caps/allowlist/pause are enforced **on-chain**, not just in the API.
`check_spend` returns numeric reason codes so the backend's dry-run simulator can explain rejects.

## D-006 — Delivery proof = canonical JSON receipt + ed25519 seller signature
Canonical body has fixed key order and no whitespace; seller signs UTF-8 bytes with its Stellar
keypair. `delivery_hash=sha256(payload)`, `receipt_hash=sha256(canonical body)` stored on-chain by
`deliver`. Signature kept outside the signed body. TLSNotary is a stretch adapter, not core.

## D-007 — Storage: SQLite via Node 24 built-in `node:sqlite`
No native module compilation on Windows; DB is a projection of chain events + orchestration
metadata. Source of truth = Soroban contract state; indexer reconciles.

## D-008 — Testnet-only demo keys committed (clearly labeled)
To make Judge Mode work against the live deployment without wallet extensions or key setup, the
repo includes throwaway **testnet-only** keys in `backend/config/demo-keys.testnet.json` with a
loud warning. No real funds. Env overrides supported for any other deployment.

## D-009 — x402 implementation is self-facilitated "exact" scheme
402 challenge via `PAYMENT-REQUIRED` header; client pays with a real SAC transfer and retries with
`X-PAYMENT` containing the tx hash; backend verifies the tx on-chain (token, from, to, amount,
success, replay). Documented as self-facilitated; official facilitator can be swapped in later.

## D-010 — Demo asset is labeled "Test USDC (TUSD)"
SAC with 7 decimals, faucet mint. `ASSET_MODE=official` switches to official testnet USDC if
available. Never described as official USDC in demo mode.

## D-011 — Hosting
No hosting credentials in this environment; ship `npm run judge` (API + web + seeded data) and note
live-link hosting as a human follow-up in SUBMISSION.md. All contract/tx links are public.

## D-012 — gh CLI unauthenticated
Cannot create/push the public GitHub repo from this machine. Repo is fully git-initialized with
task commits; SUBMISSION.md lists `gh repo create` + push as the only human step.
