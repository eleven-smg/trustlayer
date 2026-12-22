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

## D-013 — Host tests use rlib-only crates; wasm via scripts/build-wasm.ps1
On this machine (MinGW GNU toolchain), linking the HOST cdylib of a contract crate with the
soroban `testutils` feature fails: GNU ld reports `export ordinal too large: 73690` (the PE
export table caps at 65535 entries). Verified 2026-12-22 on trustlayer (sdk 29.0.1) and
confirmed the same class of failure on guardrail (sdk 30.1.0: its test exes linked, but
`target/debug/build/guardrail/*/out/guardrail.dll` is 0 bytes).

Decision: contract crates declare `crate-type = ["rlib"]` so `cargo test` works natively
(46 tests: 29 escrow + 17 policy, all green). `stellar contract build` only builds crates that
list cdylib in their manifest, so with rlib-only it silently no-ops (exit 0, no output).
`scripts/build-wasm.ps1` reproduces the CLI pipeline without the manifest filter:
`cargo rustc --crate-type=cdylib --target=wasm32v1-none --release` (the CLI passes the same
flag; command line overrides the manifest) + `stellar contract optimize` + freshness/size
verification. Artifacts land in `contracts/target/wasm32v1-none/release/`.

## D-014 — Policy contract v0.2 correctness fixes (found by its test suite)
1. `set_paused` now verifies the caller owns the policy (previously any caller could pause any
   agent) and returns NoPolicy instead of panicking on a missing policy.
2. `record_spend` hard-resets the rolling 24h window on rollover (spent_today=0, day_start=now)
   before the cap check. Previously the window never reset, so the daily cap silently stopped
   enforcing after day 1.
3. `set_policy` updates keep the rolling-window counters and paused flag for the same token and
   reset only the window for a different token; lifetime totals always persist. An owner updating
   caps mid-day no longer grants a fresh daily allowance.
4. New view `get_policy(agent) -> Option<Policy>` for the backend/API and tests.
5. `set_allowed`/`set_paused`/`record_spend` return NoPolicy (error) instead of unwrap-panic.

## D-015 — Toolchain correction (supersedes parts of D-002/D-003)
Actual working setup (verified by real wasm artifacts + testnet deploys): global rustup toolchain
stable-x86_64-pc-windows-gnu (rustc/cargo 1.100.1), soroban-sdk 29.0.1 (NOT 30.x), stellar CLI
30.1.0. No repo-local .toolchain/ is needed (the earlier rustup-download failures were a shim/
network issue fixed by RUSTUP_TOOLCHAIN pinning per BUILD-RECIPE.md). The earlier
"msvc link.exe not found / Rust limitation" statements were wrong and are retracted: wasm builds
and testnet deploys work on this machine (see P1-T2 commit + deployments/testnet.json).
## D-016 — stellar CLI Option<Address> args deliver None (workaround: TS SDK in P3)
`stellar contract invoke` cannot pass a `Some(address)` to an `Option<Address>` contract arg:
bare StrKey is rejected ("ensure proper JSON syntax"), and both JSON formats that parse
(`{"Contract":"C..."}` and the JSON string `"C..."`) reach the contract as `None` (verified:
`set_policy_contract` tx 44f7cf2d... confirmed successful on-chain, yet `get_config` still shows
`policy_contract: null`; simulation of the same call succeeds and emits PolicyContractChanged).
Impact is cosmetic for v0.2: the escrow `fund()` hook uses the shared `evaluate` function and the
backend performs full policy enforcement (`record_spend`), so the stored link is informational.
Plan: set it from the backend/orchestration scripts via `@stellar/stellar-sdk` (P3-T1/P3-T3),
where Option args are native. Do not claim the on-chain link is set until a view call proves it.

