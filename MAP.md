# TrustLayer — MAP (north star, frozen scope)

> **Verified delivery. Escrowed USDC. Spend guardrails. Receipts.**
> The trust layer for AI-agent commerce on Stellar.

Status: **v1.0 scope LOCKED** (2026-12-20). New ideas → `BACKLOG.md` only.

---

## 1. North star

AI agents are becoming economic actors: with x402 / MPP they can pay per request in USDC on
Stellar in milliseconds. But agent payments today are **irreversible, unverified, unbounded and
unaccounted for**:

| Pain | Who feels it | Today |
| --- | --- | --- |
| No proof the seller delivered what was agreed | Buyer agent / its owner | Pay first, hope later |
| No recourse when delivery is wrong or missing | Buyer agent / its owner | None |
| No budget firewall — a runaway loop can drain a wallet | Owner / treasury | Post-hoc alerts at best |
| No reconciliation trail for agent spend | Finance / ops | Spreadsheets, block explorers |

**TrustLayer** is the missing trust layer: a Soroban **pay-on-proof escrow**, a **spend policy
firewall** enforced on-chain at funding time, **signed delivery receipts** bound to an on-chain
hash, an **x402 paid-API path that issues receipts**, and an **ops dashboard** with a dry-run
policy simulator, dispute console, verifier and CSV export.

One sentence: *every agent payment gets recourse, a budget, and a receipt.*

## 2. Users & jobs to be done

1. **Agent operator (buyer side)** — "Let my agent buy data/compute, but cap it, allowlist
   sellers, and give me proof + a refund path."
2. **Agent/service seller** — "Get paid automatically when I provably deliver, without chasing
   invoices or trusting the buyer to click approve."
3. **Ops / finance** — "Show me what agents spent, on what, with receipts I can export."
4. **Arbiter (demo: platform key)** — "Resolve the rare dispute quickly with an on-chain split."

## 3. Why this wins (differentiation)

- Existing Stellar escrow demos (QuestBoard, Hive, SecureFlow) are *human* escrows with no
  delivery proof, no policy engine, no agent/x402 story, no ops layer.
- x402/MPP demos show *payment*, not *trust*: no verification, no budget, no books.
- TrustLayer combines four things that only make sense together: **escrow + proof + policy +
  receipts**, with real testnet contracts, a real dispute, and a production-grade test suite.

## 4. Architecture

```
                       ┌────────────────────────────────────────────────┐
  Judge / operator     │  Frontend (Vite + React + TS + Tailwind)       │
  ───────────────────► │  Judge Mode · Jobs · Policies · Receipts ·     │
                       │  Verify · x402 playground                      │
                       └───────────────┬────────────────────────────────┘
                                       │ REST /api
                       ┌───────────────▼────────────────────────────────┐
  Buyer agent  ──────► │  Backend (Node 24 + Hono + SQLite projection)  │
  Seller agent ──────► │  · job orchestration & role signers           │
  (CLI scripts)        │  · receipt canonicalizer + ed25519 verifier    │
                       │  · Soroban RPC client (submit/simulate)        │
                       │  · event indexer → jobs/events/receipts        │
                       │  · x402 "exact" self-facilitated paywall       │
                       │  · policy dry-run simulator · CSV export       │
                       └───────┬───────────────────────┬────────────────┘
                               │ Soroban RPC           │ HTTPS
                 ┌─────────────▼──────────┐   ┌────────▼───────────────┐
                 │ Stellar Testnet        │   │ Seller premium API      │
                 │  escrow contract       │   │ /api/x402/data (402)    │
                 │  policy contract       │   └────────────────────────┘
                 │  TUSD SAC (demo token) │
                 └────────────────────────┘
```

### Contracts (Soroban, Rust, `soroban-sdk` 30.x)

**escrow** — one job = one escrow. States:

```
Created ──fund──► Funded ──deliver──► Delivered ──approve / auto_release──► Released
   │                 │                    │
   │cancel           │expire (past due)   ├─dispute──► Disputed ──resolve(bps)──► Released | Refunded | Resolved
   ▼                 ▼                    │
Cancelled         Refunded                 └─(challenge window elapses)──► Released (anyone can trigger)
```

| fn | auth | guard |
| --- | --- | --- |
| `init(admin, policy: Option<Address>)` | deployer | once |
| `set_admin(admin, new_admin)` | admin | |
| `set_policy_contract(admin, Option<Address>)` | admin | |
| `create_job(buyer, seller, token, amount, deadline, challenge_window, arbiter, spec_hash)` | buyer | amount>0, deadline>now, window in [60, 30d], buyer≠seller |
| `fund(job_id)` | buyer | Created, before deadline, policy `record_spend` must pass |
| `deliver(job_id, delivery_hash, receipt_hash)` | seller | Funded, now ≤ deadline |
| `approve(job_id)` | buyer | Delivered |
| `auto_release(job_id)` | anyone | Delivered, now ≥ delivered_at + challenge_window |
| `dispute(job_id, reason_hash)` | buyer | Delivered, within challenge window |
| `resolve(job_id, buyer_refund_bps)` | job arbiter | Disputed, bps ≤ 10000; split transfer |
| `cancel(job_id)` | buyer | Created |
| `expire(job_id)` | anyone | Funded, now > deadline |
| `get_job`, `job_count`, `get_config` | view | |

Every transition emits `("job", "<event>")` with a typed struct payload for the indexer.
Persistent job entries are TTL-extended on every touch (30-day threshold / 180-day extend).

**policy** — one policy per agent address, owner-controlled:

```
Policy { owner, agent, token, per_tx_cap, daily_cap, allowlist_only, paused,
         spent_today, day_start, total_spent, total_txs, updated_at }
```

| fn | auth | notes |
| --- | --- | --- |
| `init(admin)` | deployer | |
| `set_policy(owner, agent, token, per_tx_cap, daily_cap, allowlist_only)` | owner | upsert, preserves counters if token unchanged |
| `set_paused(owner, agent, paused)` | owner | kill switch |
| `allow_seller(owner, agent, seller)` / `revoke_seller(...)` | owner | allowlist |
| `check_spend(agent, seller, amount) -> u32` | view | 0=OK, else reason code (used by `simulatePolicy`) |
| `can_spend(agent, seller, amount) -> bool` | view | contract-friendly |
| `record_spend(agent, seller, amount)` | agent | enforces check, rolls the 24h window, updates totals |
| `get_policy`, `is_allowed` | view | |

The escrow calls `policy.record_spend(buyer, seller, amount)` inside `fund()` when a policy
contract is configured; a rejection aborts funding (`EscrowError::PolicyRejected`).

### Token / asset mode
`ASSET_MODE=demo` (default): a clearly-labeled **Test USDC (TUSD)** Stellar Asset Contract,
7 decimals, minted by a faucet script. `ASSET_MODE=official` swaps in the official testnet USDC
SAC via env; we never call the demo asset official USDC.

### Delivery proof (canonical receipt)
```json
{"v":1,"network":"testnet","job_id":1,"buyer":"G...","seller":"G...","amount":"10000000",
 "token":"C...","spec_hash":"<64 hex>","delivery_hash":"<64 hex>","delivered_at":1797885000,
 "nonce":"<32 hex>"}
```
- `delivery_hash = sha256(payload bytes)`.
- Seller signs the canonical UTF-8 JSON with its Stellar ed25519 key (`signature` base64,
  kept outside the signed body). Backend verifies signature + hash + on-chain `delivery_hash`
  and `receipt_hash = sha256(canonical body)` stored by `deliver`.
- TLSNotary/attestation adapter is an optional stretch behind a flag; never in the critical path.

### x402 path (self-facilitated "exact" scheme on Stellar testnet)
1. `GET /api/x402/data?symbol=BTC` without payment → `402` + `PAYMENT-REQUIRED` (base64 JSON:
   scheme `exact`, network `stellar:testnet`, asset = token SAC, amount, payTo = seller,
   resource, nonce, expiry).
2. Buyer agent sends a real SEP-41 `transfer` to `payTo` on testnet, gets `txHash`.
3. Retry with `X-PAYMENT: base64({scheme, network, txHash, from})`.
4. Backend verifies the tx on-chain (successful, correct token/from/to/amount, not replayed),
   returns the data + `X-PAYMENT-RESPONSE` receipt, records it in the receipts ledger.
MPP adapter: documented mapping in README (challenge header → `WWW-Authenticate: Payment`),
implemented only if time remains after v1.0.

## 5. Data model (backend SQLite projection)

- `jobs(id, buyer, seller, token, amount, deadline, challenge_window, spec_hash, arbiter,
  state, created_at, funded_at, delivered_at, delivery_hash, receipt_hash, dispute_reason_hash,
  resolved_at, buyer_refund_bps, create_tx, fund_tx, deliver_tx, approve_tx, dispute_tx,
  resolve_tx, updated_at)`
- `job_events(id, job_id, kind, ledger, tx_hash, at, data_json)` — on-chain event timeline.
- `policies(agent, owner, token, per_tx_cap, daily_cap, allowlist_only, paused, spent_today,
  day_start, total_spent, total_txs, updated_at)` + `policy_sellers(agent, seller, allowed)`.
- `receipts(id, kind[escrow|x402], job_id?, payer, payee, amount, token, payload_hash,
  receipt_hash, signature, canonical_json, tx_hash, created_at, verified)`.
- `x402_payments(tx_hash PK, resource, payer, payee, amount, nonce, created_at)` — replay guard.
- `meta(key, value)` — indexer cursor, seed marker.

## 6. Demo script (seeded "Judge Mode", < 3 min)

1. Dashboard: network badge, 3 stats, policy card (cap $5/tx, $20/day, allowlist), 2 seeded jobs.
2. **Job #1 (happy path)**: buyer created & funded → seller delivered (hash verified) → buyer
   approves (or wait for auto-release) → Released, receipt + tx link.
3. **Job #2 (bad delivery)**: seller submits a payload whose hash does **not** match the
   spec/claimed hash → verifier flags mismatch → buyer disputes → arbiter resolves 100% refund →
   Refunded, receipts updated.
4. **Policy firewall**: simulate a $50 payment → rejected (per-tx cap) with reason; pause policy →
   fund attempt reverts on-chain; unpause.
5. **x402**: call premium endpoint → 402 → agent pays → data + receipt appears in ledger; CSV
   export downloads.

## 7. Scope lock / non-goals

In v1.0: the four contracts/features above, testnet deploy, API, UI, agents, tests, CI, docs,
video script, submission assets. Explicitly **not** in v1.0: mainnet, fiat ramps, legal
arbitration, mobile, ZK/TLSNotary in the core path, multi-arbiter quorum, MCP server, reputation
contract (all in BACKLOG).

## 8. Risks & fallbacks (pre-approved)

| Risk | Fallback |
| --- | --- |
| Rust toolchain/deploy blocked > 45 min | Full tested Rust source in repo; deploy minimal contract if possible; last resort clearly-labeled local emulator for UI. Never fake tx hashes. |
| TLSNotary complexity | Seller-signed receipt + payload hash + buyer acceptance (already core). |
| No official testnet USDC | Labeled TUSD SAC + faucet; `ASSET_MODE=official` switch. |
| No x402 facilitator | Self-facilitated exact scheme (above), documented. |
| No wallet extension | Embedded demo keypairs server-side (testnet-only). |
| No hosting creds | `npm run judge` local walkthrough + note in SUBMISSION.md. |

## 9. Definition of Done (v1.0)

- [ ] Both contracts deployed to testnet; IDs + deploy tx hashes in README/SUBMISSION.
- [ ] All Rust unit tests + backend tests pass; CI green locally (`npm run ci`).
- [ ] Seeded judge demo runs end-to-end on testnet: good job releases, bad job disputes/refunds.
- [ ] Policy simulator returns on-chain reason codes; paused policy blocks funding on-chain.
- [ ] Receipt verify endpoint checks hash + signature + on-chain binding.
- [ ] x402 402→pay→200 flow works with real testnet tx + receipt in ledger; CSV export works.
- [ ] `agents/buyer` + `agents/seller` run the full cycle non-interactively.
- [ ] README (architecture, 5-min walkthrough, limitations/roadmap), SUBMISSION.md, demo script,
      `.env.example`, one-command setup.
- [ ] No secrets beyond clearly-labeled testnet demo keys; no real funds.
