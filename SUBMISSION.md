# SUBMISSION — Stellar Hacks: Full Orbit · TrustLayer

**Track:** TrustLayer (AI-agent commerce trust layer on Stellar)
**Tagline:** Verified delivery. Escrowed USDC. Spend guardrails. Receipts.
**Deadline:** 2026-12-29 20:00 UTC · **Build window:** Dec 14–29, 2026 (all work in this repo)

> Filled in as milestones land. Nothing here claims a tx or deployment that does not exist.

## Deliverables checklist

| Requirement | Status | Link / location |
| --- | --- | --- |
| Public repo + README | ⏳ pending push (gh CLI unauthenticated on build machine) | local repo, `README.md` |
| Testnet deployment (contract IDs) | ⏳ P1-T2 | `deployments/testnet.json` |
| Deploy tx hashes | ⏳ P1-T2 | `deployments/testnet.json` |
| Run instructions / live link | ⏳ P6-T2 | README quickstart, `npm run judge` |
| Demo video | ⏳ P7-T1 | `docs/DEMO_SCRIPT.md` (script), video to be recorded |
| Work done Dec 14–29 | ✅ | git history from 2026-12-20 |

## Judging map

- **Working product (30):** live testnet contracts + API + UI judge mode + agent CLIs; seeded
  good/bad job story; real tx links.
- **Innovation (25):** pay-on-proof escrow + on-chain spend firewall + signed receipts + x402
  receipts in one agent-commerce trust layer; policy dry-run simulator with on-chain reason codes.
- **Market fit (25):** x402/MPP make agent payments trivial but trustless; buyers need recourse,
  budgets, and books. Every agent-payment platform needs this layer.
- **Code quality (20):** Rust unit tests, backend tests, CI, typed API, docs, security notes.

## Human follow-ups (cannot be done in this environment)
1. Create + push public GitHub repo (`gh auth login` then `gh repo create ... --source . --push`).
2. Optional: host API + web (no hosting credentials here); `npm run judge` runs locally.
3. Record the demo video following `docs/DEMO_SCRIPT.md`.
