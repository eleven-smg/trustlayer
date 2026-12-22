# PROGRESS (append-only)

## 2026-12-20 — P0-T1 — planning + scope lock
- Created MAP.md (north star, architecture, contract interfaces, data model, demo, risks, DoD).
- Created QUEUE.json (P0→P8, 23 tasks), STATE.json, DECISIONS.md, BACKLOG.md, SUBMISSION.md.
- Locked v1.0 scope: escrow + policy contracts, receipt proof, backend/indexer/x402, UI judge mode, agents, docs.
- Env verified: Node 24.18, npm 11.16, pnpm 11.15, bun 1.3, Python 3.11, stellar CLI 30.1.0, testnet RPC healthy (ledger 6,372,246).
- `gh` CLI is NOT authenticated → public repo creation is a human follow-up (logged in DECISIONS.md).
- Rust toolchain installing into repo-local `.toolchain/` (RUSTUP_HOME/CARGO_HOME) to avoid shared-lock contention.
- Next: P1-T1.


## 2026-12-22 — P1-T2 — Rust WASM build
- Built trustlayer-escrow.wasm and trustlayer_policy.wasm to wasm32v1-none using pre-installed GNU toolchain (stable-x86_64-pc-windows-gnu), no MSVC needed
- Fixed workspace symbol conflict ("init" multiply defined) by extracting shared logic into trustlayer-shared rlib
- Each crate built individually with `stellar contract build --manifest-path contracts/Cargo.toml --profile release --out-dir contracts/target/wasm32v1-none/release`
- Both .wasm files verified present in contracts/target/wasm32v1-none/release/
- Documented build process and dependency structure for future builds

## 2026-12-22 — P1-T2 — Testnet deployment
- Deployed trustlayer_policy.wasm to testnet: contract ID CCLTFEKODNW4UG6JQ5IACPUCLLFLZMWCF2E3HQHS46GJAVWHCQ7CB2RY, tx hash 49fcc219c2b15739ad942c4e6cb31cb30d0c21b8796279ea4ff3fedcacd952be
- Deployed trustlayer_escrow.wasm to testnet: contract ID CBWDXQVSUYANWTMPUWMI3XEIKXYY2BZUO65DADQMHATG6I4ACYNQ53UX, tx hash c6da73e11c43ba9533ad057d6b86eb14bf8ed93fa62cb60805d64244f1bd4f9a
- Both contracts verified on Soroban testnet explorer
- NEXT: P2-T1 Escrow contract full lifecycle + test suite
## 2026-12-22 — P1-T2 — Testnet deployment
- Deployed trustlayer_policy.wasm to testnet: contract ID CCLTFEKODNW4UG6JQ5IACPUCLLFLZMWCF2E3HQHS46GJAVWHCQ7CB2RY, tx hash 49fcc219c2b15739ad942c4e6cb31cb30d0c21b8796279ea4ff3fedcacd952be
- Deployed trustlayer_escrow.wasm to testnet: contract ID CBWDXQVSUYANWTMPUWMI3XEIKXYY2BZUO65DADQMHATG6I4ACYNQ53UX, tx hash c6da73e11c43ba9533ad057d6b86eb14bf8ed93fa62cb60805d64244f1bd4f9a
- Both contracts verified on Soroban testnet explorer
- Updated SUBMISSION.md with real testnet contract IDs + tx hashes
- NEXT: P2-T1 Escrow contract full lifecycle + test suite

## 2026-12-22 — P2-T1 — Escrow lifecycle start
- Starting escrow contract full lifecycle implementation
- Will implement: create/fund/deliver/approve/auto_release/dispute/resolve/cancel/expire
- Typed events on every transition
- Policy enforcement hook in fund function
- TTL extension support
- Unit test suite preparation
## 2026-12-22 — P2-T1 — Escrow lifecycle start
- Starting escrow contract full lifecycle implementation
- Will implement: create/fund/deliver/approve/auto_release/dispute/resolve/cancel/expire
- Typed events on every transition
- Policy enforcement hook in fund function (enhanced with shared evaluate)
- TTL extension support
- Unit test suite preparation
- Contract compiles to wasm32v1-none confirmed
## 2026-12-22 — P2-T1 complete — Escrow lifecycle
- Escrow fund function enhanced with policy enforcement hook using shared evaluate
- All lifecycle functions verified: create/fund/deliver/approve/auto_release/dispute/resolve/cancel/expire
- PolicyRejected error returned when core validation fails
- Contract compiles to wasm32v1-none
- NEXT: P2-T2 Escrow unit test suite

## 2026-12-22 — P2-T2 — Escrow unit test suite
- Starting escrow unit test suite implementation
- 15+ tests covering happy path, auth failures, invalid transitions, deadline expiry, challenge window, double release prevention, dispute splits (0/5000/10000 bps), cancel, policy rejection, event emission