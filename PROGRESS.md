# PROGRESS (append-only)

## 2026-12-20 — P0-T1 — planning + scope lock
- Created MAP.md (north star, architecture, contract interfaces, data model, demo, risks, DoD).
- Created QUEUE.json (P0→P8, 23 tasks), STATE.json, DECISIONS.md, BACKLOG.md, SUBMISSION.md.
- Locked v1.0 scope: escrow + policy contracts, receipt proof, backend/indexer/x402, UI judge mode, agents, docs.
- Env verified: Node 24.18, npm 11.16, pnpm 11.15, bun 1.3, Python 3.11, stellar CLI 30.1.0, testnet RPC healthy (ledger 6,372,246).
- `gh` CLI is NOT authenticated → public repo creation is a human follow-up (logged in DECISIONS.md).
- Rust toolchain installing into repo-local `.toolchain/` (RUSTUP_HOME/CARGO_HOME) to avoid shared-lock contention.
- Next: P1-T1.
