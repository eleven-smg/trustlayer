# TrustLayer Feature Guide

This guide inventories every user-facing surface in the shipped TrustLayer repository (frontend under `frontend/src/`, backend under `backend/src/`, CLIs under `agents/src/` and `scripts/`). It is written for a judge or new user opening the app for the first time.

**How this guide was verified:** every item below was checked against the actual source files (`frontend/src/pages/*.tsx`, `frontend/src/components/Layout.tsx`, `frontend/src/components/ui.tsx`, `frontend/src/lib/api.ts`, `backend/src/server.ts`, `backend/src/routes/*.ts`, `agents/src/*.ts`, root `package.json`) and against the existing screenshots in `docs/screenshots/`. It was **not** re-run live against the backend during this documentation pass; a full live testnet walkthrough (two seed/smoke runs, x402, verifier, receipts/CSV, error surfaces) was separately executed in `docs/QA.md` (P5-T1), and runtime behaviour that depends on a live Stellar testnet RPC is marked as such. Anything dead, disabled, stale or unverified is listed in [Known gaps, dead controls and caveats](#known-gaps-dead-controls-and-caveats).

**Guided tour:** open `docs/tour/onboarding.html` by double-clicking it (single self-contained file, screenshots embedded, no network required). **Demo video:** `docs/assets/trustlayer-demo.mp4` (1:57 narrated walkthrough; script in `docs/DEMO_SCRIPT.md`).

---

## 1. Before you start: running the app

Requirements: Node.js >= 24 (the backend uses built-in `node:sqlite`). Testnet only — the committed `backend/config/demo-keys.testnet.json` contains throwaway testnet keys for buyer, seller, arbiter and owner; never use them with real funds.

| Goal | Command | Notes |
| --- | --- | --- |
| Install dependencies | `npm install` | From the repo root. |
| Start the API | `npm run dev:api` | Default `127.0.0.1:8787`; override with `PORT` / `HOST`. Starts the event indexer (5 s poll) when a live deployment is configured. |
| Start the web UI | `npm run dev:web` | Vite dev server; `/api` is proxied to `http://127.0.0.1:8787` unless `VITE_API_BASE` is set. |
| Seed the demo story | `npm run seed` | Idempotent. Sets the buyer policy (`perTxCap` = 0.01 TUSD, `dailyCap` = 0.05 TUSD, allowlist-only), allowlists the demo seller, and creates/advances `[seed:good]` (Released) and `[seed:bad]` (Refunded) jobs. Challenge window defaults to 60 s (`SEED_CHALLENGE_WINDOW`, minimum 60). Needs `API_BASE` if the API is not on port 8787. |
| Smoke test the seeded story | `npm run smoke` | Checks API projection and on-chain state for the marker jobs. |
| Backend tests | `npm run test:api` | 115 backend tests (verified 2026-12-31). |
| Agents tests | `npm run test:agents` | 4 helper tests per README. |
| Contract tests / build | `npm run test:contracts`, `npm run build:contracts` | Via `scripts/contracts.mjs` (skips only when no Rust/cargo toolchain exists). |
| Production builds | `npm run build:api`, `npm run build:web` | Frontend build runs `tsc --noEmit && vite build`. |
| Local CI | `npm run ci` | Runs backend, agents, frontend and contract checks (`.github/workflows/ci.yml` equivalent). |
| **Judge convenience script** | `npm run judge` | Read-only readiness check + walkthrough (verified 2026-12-31, exit 0). Add `-- --live` (with the API running) to run `npm run seed` then `npm run smoke`. `--help` prints usage. |
| **Judge runbook** | read `docs/JUDGE_RUNBOOK.md` | Fresh-clone-to-demo steps, expected outputs, troubleshooting, and the 2026-12-31 fresh-clone verification record. |

Useful environment variables read from source: `PORT` (8787), `HOST` (127.0.0.1), `TRUSTLAYER_DB` (`backend/data/trustlayer.db`), `API_BASE` (CLIs, default `http://127.0.0.1:8787`), `VITE_API_BASE` (frontend, default `/api`), `DEFAULT_CHALLENGE_WINDOW` (300 s), `DEFAULT_DEADLINE` (3600 s), `X402_PRICE` (500000 base units = 0.05 TUSD), `X402_RESOURCE` (`/api/x402/data`), `X402_CHALLENGE_TTL` (600 s), `SEED_CHALLENGE_WINDOW` (60 s).

---

## 2. Global shell and navigation

These elements appear on every page (`frontend/src/components/Layout.tsx`, `App.tsx`, `lib/toast.tsx`, `lib/useHashRoute.ts`).

- **Hash routing** — the app is a single page using URL hashes; no server-side routes are needed. Use `#/` (Dashboard), `#/jobs`, `#/jobs/<id>`, `#/policies`, `#/receipts`, `#/verify`, `#/verify/job/<id>`. Invalid job ids show an "Invalid job id" empty state and unknown paths show "Page not found" (corrected 2026-12-31; see caveats).
- **Sidebar navigation (desktop, ≥1024 px)** — fixed left sidebar with the TrustLayer brand (click returns to `#/`) and five links: Dashboard, Jobs, Policies, Receipts, Verify. The active link is highlighted with a green dot. Use the sidebar links or enter the hash URL directly.
- **Mobile top bar and nav (<1024 px)** — brand, network badge, and a horizontally scrollable row of the same five nav links. Swipe the nav row sideways if a link is clipped.
- **Demo banner** — a yellow strip below the header shown whenever `assetMode === "demo"` or `hasLiveDeployment` is false. It reads "Demo mode · Testnet TUSD and demo keys only — not real money." and appends "Backend contracts are not configured." if no live deployment is configured. Informational only; it cannot be dismissed.
- **Network / health pill (sidebar bottom)** — shows an API status card: "Checking API…" while loading, "API offline / Start the backend with npm run dev:api" when unreachable, otherwise "Network" with a Live or Scaffold badge, network name (e.g. testnet), asset label (TUSD in demo mode, USDC in official mode), an "Ephemeral keys: …" warning if any role has no configured key, and the persisted indexer cursor. Refreshes every 30 s automatically. When the API is unreachable, the "Retry connection" button re-checks immediately.
- **Footer** — product tagline plus shortened escrow and policy contract IDs (or "no escrow configured"). Decorative.
- **Toasts** — bottom-right (bottom full-width on mobile) notifications for action results. Success/info/warning toasts auto-dismiss after 5 s, errors after 8 s; each has a × close button. At most five are visible at once (oldest trimmed). Screen-reader live region is polite.
- **External links** — transaction hashes (`0x…`-style 64-hex Stellar hashes), account addresses and contract IDs open `stellar.expert/explorer/testnet/...` in a new tab. These require internet access and are not part of the UI itself.
- **Copy buttons** — hash/address/JSON "Copy" chips copy to the clipboard via `navigator.clipboard` and flip to "Copied" for 1.6 s. If clipboard access is blocked by the browser, the label simply does not change (no error shown).

---

## 3. Dashboard / Judge checklist (`#/`, `pages/Overview.tsx`)

The landing page is titled "TrustLayer control room" with the eyebrow "Judge Mode · Stellar testnet". It loads `GET /api/health` and `GET /api/jobs` on mount; there is **no auto-refresh** on this page.

- **Refresh** — top-right button; re-fetches health and jobs and shows a spinner while loading. Errors appear in a red banner with a Retry button.
- **Guided judge checklist** — a card with seven clickable steps, each linking to a page:
  1. *Set a spend guardrail* → `#/policies`
  2. *Create and fund escrow* → `#/jobs`
  3. *Deliver with a signed receipt* → `#/jobs`
  4. *Release or dispute* → `#/jobs`
  5. *Verify the receipt* → `#/verify`
  6. *Pay an x402 call* → `#/verify`
  7. *Export the ledger* → `#/receipts`

  The links go to the page, not to a specific job/record. The "~3 minutes on testnet" badge is static copy.
- **Deployment summary stat cards** — four cards: Network (name + "Contracts live on testnet" / "Deployment not configured"), Jobs indexed (total, with `active · released` hint), Escrow contract (shortened ID, or "Not deployed"), Asset (USDC/TUSD and token name).
- **Recent jobs** — the five most recently updated jobs from the backend, newest first. Each row shows `#id`, spec (or "Untitled job", linking to `#/jobs/<id>`), amount, relative time, create-transaction link and state badge. "View all →" opens `#/jobs`. When there are no jobs, an empty state offers an "Open jobs" button.
- **Deployment card** — shortened Escrow and Policy IDs, indexer cursor (truncated with full value on hover), and a "Design system" swatch row (Released / Funded / Disputed / Refunded / x402 badges — purely decorative).
- **Module cards** — four cards linking to Jobs ("Escrow jobs"), Policies ("Spend guardrails"), Receipts ("Receipts ledger") and Verify ("Delivery verifier"). Their badges (`P3-T3`, `P3-T4`, `P3-T5`, `P4-T4`) are roadmap IDs, not live status indicators.

---

## 4. Jobs list (`#/jobs`, `pages/Dashboard.tsx`)

The Jobs page lists jobs from `GET /api/jobs`. It silently polls every **6 seconds**; the "Refresh" button forces an immediate reload.

- **Refresh** — header button; shows a spinner while re-fetching. An error banner with Retry appears on failure.
- **+ Create job** — opens the "Create escrow job" modal (see below). Also available from the empty-state button when there are no jobs.
- **Summary cards** — Total jobs, Active (Created + Funded + Delivered + Disputed), Released ("Paid to seller"), and Refunded / resolved (Refunded + Resolved).
- **Spend guardrail summary** — shows the policy (`GET /api/policies/<buyer>`) for the **buyer of the newest job** (by `updatedAt`), with status badges (Active/Paused, Allowlist only/Open sellers, `N txs`), a daily-spend progress bar (green below 70 %, amber 70–90 %, red 90 %+), per-tx cap, daily cap and total spent. "Manage →" opens `#/policies`. If there are no jobs yet, the card says no buyer policy was found even if a policy exists on-chain; it is only refreshed on the 6 s job poll.
- **Filter jobs — search** — client-side search box ("Search by id, spec or address…"). Matches an exact job id (`3` or `#3`), or a case-insensitive substring of the spec, buyer address or seller address.
- **Filter jobs — state tabs** — buttons for All, Created, Funded, Delivered, Disputed, Released, Refunded, Resolved and Cancelled, each with a count. Filters combine with the search box. When nothing matches, a "Clear filters" button resets both.
- **Job cards** — two-column grid on medium+ screens, sorted by `updatedAt` descending. Each card shows `#id`, state badge, a green dot for non-terminal jobs, spec title and "Open job →" (both link to `#/jobs/<id>`), amount, relative update time, shortened buyer/seller addresses, and the latest transaction link (approve → autoRelease → resolve → deliver → fund → create, first present). Clicking the title or "Open job →" (or navigating to `#/jobs/<id>`) opens the job detail.
- **Create escrow job modal** — opens from "+ Create job". Click the × or Cancel to close (Escape and backdrop clicks do **not** close it). Fields:
  - **Spec** — free text, default `TrustLayer UI demo job`. The backend hashes it with SHA-256 into the on-chain spec hash.
  - **Amount (TUSD/USDC)** — decimal string, default `0.001`. Must be positive with at most 7 decimals; converted to integer base units (7 decimals) before `POST /api/jobs`.
  - **Challenge window (seconds)** — default `300`; the UI requires at least 60. The backend additionally caps it at 2,592,000 s (30 days).
  - **Deadline** — `datetime-local` input, default now + 1 hour. Must be in the future.
  - **Show/Hide role overrides** — expands optional Buyer, Seller and Arbiter address fields (`G…`). Leave blank to use the backend's configured demo accounts.
  - **Create job** — submits `POST /api/jobs`, disables the form while submitting, shows a success toast ("Job #N created", tx snippet) and navigates to `#/jobs/N`; failures show an inline error banner and an error toast. Cancel/× are disabled while the request is in flight.

---

## 5. Job detail and escrow lifecycle (`#/jobs/<id>`, `pages/JobDetail.tsx`)

The detail page loads `GET /api/jobs/:id`, timeline, job receipts and health in parallel, then silently polls every **5 seconds** (the countdown clock ticks every second). "Refresh" forces a reload. "← Back to jobs" returns to `#/jobs`. If the job is missing, an empty state "Job #N not found" with a Retry button is shown.

- **Header** — eyebrow "Escrow job #N", title = spec (or "Job #N"), current state badge, Refresh button.
- **Lifecycle card** — a vertical stepper: Created (always reached), Funded, Delivered, an optional Disputed step when the dispute path was taken, and a final step labelled with the terminal state or "Settlement"/"Resolution" with a hint. Each reached step shows the timestamp and a transaction link; unreached steps are greyed with a hint.
- **Actions card** — actions depend on the job state. All actions are signed by the backend's configured demo role keys and settle on testnet; every action button is disabled while any action is in flight; results/errors are shown as toasts and the page reloads.
  - **Created**
    - **Fund escrow** — `POST /api/jobs/:id/fund`. Runs the buyer's on-chain policy preflight first; a paused/over-cap/not-allowlisted policy returns HTTP 422 `POLICY_REJECTED` with no transaction submitted.
    - **Cancel job** — asks `window.confirm("Cancel unfunded job #N?")`; `POST /api/jobs/:id/cancel`.
    - **Expire** — only shown when the deadline has already passed; `POST /api/jobs/:id/expire` (refunds the buyer).
  - **Funded**
    - **Delivery payload** — textarea, default `TrustLayer delivery job N`. The backend hashes it into the delivery hash and stores a seller-signed receipt on-chain.
    - **Deliver with signed receipt** — `POST /api/jobs/:id/deliver`; disabled while the payload is empty. On success the deliverable (payload + signed receipt) is stored for the verifier.
    - **Cancel job** — confirms "Cancel funded job #N? This refunds the buyer on-chain."; `POST /api/jobs/:id/cancel`.
    - **Expire** — shown only after the deadline; `POST /api/jobs/:id/expire`.
  - **Delivered**
    - **Approve & release** — `POST /api/jobs/:id/approve`; pays the seller and moves to Released.
    - **Auto-release** — `POST /api/jobs/:id/auto-release`; **disabled** until the challenge window has elapsed (`deliveredAt + challengeWindow`). A live countdown reads "Auto-release unlocks in Ns" or "Challenge window elapsed — auto-release is available." Hovering shows the same state as a tooltip.
    - **Dispute reason** — textarea, default `Delivered payload does not match the agreed spec`.
    - **Dispute delivery** — `POST /api/jobs/:id/dispute`; disabled while the reason is empty.
  - **Disputed**
    - **Buyer refund slider** — range 0–10000 basis points, step 100, default 5000 (50 %). Preset buttons: 0 %, 25 %, 50 %, 75 %, 100 %. A number input accepts any integer 0–10000 (clamped/rounded). The card previews "Buyer receives" and "Seller receives" amounts live.
    - **Resolve dispute (X% refund)** — `POST /api/jobs/:id/resolve` with `buyerRefundBps`. Resulting state depends on the split: 10000 bps → Refunded, 0 bps → Released, anything else → Resolved.
  - **Terminal states (Released / Refunded / Resolved / Cancelled)** — no action buttons. Shows "Job #N is final: <state>", Seller payout, Buyer refund, Refund split (basis points if > 0), and the dispute reason if one was recorded.
- **On-chain event log** — indexed escrow contract events for the job, sorted by ledger then time (polled every 5 s). Each row shows event kind (e.g. `job_created`, `job_funded`, `job_delivered`, `job_disputed`, `job_resolved`), ledger number, transaction link and timestamp. Empty state explains the indexer polls Soroban RPC every 5 seconds.
- **Job details card** — Amount (formatted + raw base units), Buyer/Seller/Arbiter account links, Token contract link, Deadline (with a red "passed" badge if passed), Challenge window in seconds, Spec hash with Copy (shortened), Delivery hash with Copy (once delivered), Receipt hash with Copy (once delivered), and relative timestamps for Created / Funded / Delivered / Settled.
- **Receipts card** — **CSV** button downloads `job-<id>-receipts.csv` from `GET /api/jobs/:id/receipts.csv` (RFC 4180; success/failure toast). The list shows each ledger row (`escrow:<jobId>:<action>`), a verified/unverified badge, transaction link, shortened signer (for signed receipts) and the payload hash when present. Empty state: "No receipts recorded yet."

---

## 6. Policies (`#/policies`, `pages/Policies.tsx`)

The page reads the on-chain policy for a buyer agent and lets the owner mutate it (owner key is held server-side). Defaults are populated from `GET /api/health` roles: agent = `roles.buyer`, seller input and simulator seller = `roles.seller`. There is **no auto-refresh**; use Refresh (disabled until an agent is loaded).

- **Buyer policy card** — heading, status badges (Paused/Active, Allowlist only/Open sellers), and:
  - **Agent address** + **Inspect policy** — enter any `G…` address and submit (or click Inspect) to load `GET /api/policies/:agent`. When the agent has no policy, an empty state reads "No policy for this agent" and explains that saving caps below creates one.
  - **Policy display** — Per-tx cap, Daily cap, Total txs; Rolling daily spend progress bar (green <70 %, amber 70–90 %, red ≥90 %) with `spentToday / dailyCap` and "Day window started <timestamp> · total spent <amount>"; Agent, Owner, Token links; Updated relative time.
- **Edit caps & pause card** — inputs are prefilled from the loaded policy and reset to on-chain values whenever the policy is reloaded.
  - **Per-transaction cap (TUSD/USDC)** — decimal string, max 7 decimals; `0` disables the per-tx cap. Invalid input shows an "Invalid caps" error toast.
  - **Daily cap (TUSD/USDC)** — decimal string, max 7 decimals; `0` disables the rolling 24 h cap.
  - **Allowlist only** — checkbox; when enabled, funding is rejected unless the seller is explicitly allowlisted.
  - **Save policy on-chain** — `PUT /api/policies/:agent`; disabled while no agent is loaded or a mutation is running. On success shows a green notice plus last-tx link and a toast, and reloads the policy.
  - **Pause policy / Unpause policy** — toggles `POST /api/policies/:agent/pause`; button label and color follow the loaded `paused` state. While paused, funding preflight rejects with `POLICY_REJECTED` and no transaction is submitted.
- **Dry-run simulator** — calls `POST /api/policies/simulate` (live on-chain `check_spend` dry-run via RPC) and decodes the result. It checks the **live contract**, not the local projection.
  - **Seller address** — defaults to demo seller. **Seller presets:** "Allowlisted seller" (demo seller), "Non-allowlisted owner" (demo policy owner), "Arbiter" (demo arbiter).
  - **Amount (TUSD/USDC)** — default `0.001`; max 7 decimals, must be positive (inline error otherwise). **Amount presets:** `0.001`, `0.01`, `0.02`, `0.1`, and "1.5× per-tx cap" (shown when a policy is loaded; computed from the current `perTxCap`).
  - **Run dry-run simulation** — disabled until an agent is loaded and a seller address is present; shows a spinner while running and an error banner on failure.
  - **Result panel** — Allowed (green) or Rejected (red) badge, numeric `code`, decoded `name`, `ledger`, human-readable `reason`, projected daily usage bar, Effective spent today, Remaining daily ("No cap" when `dailyCap` is 0), Projected remaining, flags (allowlisted / not allowlisted, paused / active), a notice when the rolling 24 h window has elapsed, and a summary line with the caps and current usage.
  - **Decoded policy codes** (from `backend/src/domain.ts`): `0 OK`, `1 NoPolicy`, `2 Paused`, `3 InvalidAmount`, `4 PerTxCapExceeded`, `5 SellerNotAllowed`, `6 DailyCapExceeded`, `7 NotOwner`, `8 InvalidCaps`, `9 AlreadyInitialized`, `10 NotInitialized`. The simulator marks only code `0` as Allowed. (Note the static explainer card below has outdated code labels — see caveats.)
- **Allowlist editor (right column)** — add or revoke sellers for the currently inspected buyer agent; each change settles on-chain and shows a toast/notice with the tx link.
  - **Seller address** — prefilled with the demo seller. **Use demo seller** fills it again.
  - **Allow seller** — `POST /api/policies/:agent/allowlist` with `allowed: true`; disabled when the input is empty or a mutation is running.
  - **Recorded entries (N)** — lists only allowlist changes recorded in this local backend SQLite projection (`GET /api/policies/:agent/allowlist`): shortened seller address with Copy, Allowed/Revoked + relative time, and a **Revoke** or **Allow again** button. If empty, a note explains that entries from earlier sessions may still exist on-chain and that the simulator checks the live contract. Pre-existing on-chain allowlist entries that were never written through this backend DB will not appear here.
- **Demo accounts (right column)** — lists Buyer agent, Seller, Arbiter and Policy owner from `/api/health` with an external address link and an **Inspect** button; the currently inspected role has an "inspected" badge. Clicking Inspect switches the policy/simulator/allowlist target to that address (arbiter/owner usually have no policy, showing the empty state).
- **How funding checks work (right column)** - static three-step explainer: (1) backend runs a read-only `check_spend` dry-run before submitting anything; (2) a rejection returns HTTP 422 `POLICY_REJECTED` with no transaction (the card now lists the correct codes: 2 paused, 3 invalid amount, 4 per-tx cap, 5 seller not allowlisted, 6 daily cap); (3) allowed spends submit the real fund transaction after the preflight against the live on-chain policy passes (corrected 2026-12-31; the card previously showed wrong code labels and claimed contract-side enforcement).
- **Errors and notices** — mutation failures show both an error banner (with Retry) and an error toast; successful mutations show a green notice banner with the transaction link and a success toast.

---

## 7. Receipts ledger (`#/receipts`, `pages/Receipts.tsx`)

The ledger lists both escrow receipts (one per lifecycle step) and x402 payment receipts. It loads `GET /api/health` and `GET /api/receipts?kind=...` on mount and on every filter change; there is **no auto-refresh**.

- **Refresh** — header button; re-fetches the current kind filter with a spinner.
- **Download CSV** — header primary button; downloads `trustlayer-receipts.csv` or `trustlayer-receipts-escrow.csv` / `trustlayer-receipts-x402.csv` from `GET /api/receipts.csv?kind=...`. The export follows the selected kind tab, but **does not apply the search box** (search is client-side only). Shows success/failure toast.
- **Summary cards** — Receipts shown (total + verified/unverified counts, reflecting the search filter), Escrow receipts (count + settled volume), x402 payments (count + paid calls volume), Asset (TUSD demo token or USDC official mode).
- **Kind tabs** — "All receipts", "Escrow", "x402"; switching refetches from the server with `?kind=` (all omits the parameter).
- **Search box** — client-side filter over receipt id, kind, `job <n>`, resource, payer, payee, tx hash, receipt hash and payload hash. Combines with the selected tab. When nothing matches, "Reset filters" clears the search and switches to All receipts. If the ledger is empty, an "Open jobs" button links to `#/jobs`.
- **Receipts table** — horizontally scrollable on narrow screens. Columns: Kind badge (escrow / x402), Receipt id (truncated, full value on hover) + shortened hash, Job / resource (escrow rows link `job #N` to `#/jobs/N`; x402 rows show the resource `/api/x402/data`), Payer → payee shortened addresses, Amount, Status badge (verified / unverified), Tx link, relative time (full timestamp on hover), Actions.
- **View** — opens the receipt modal: kind + status badges, full receipt id, created timestamp, Close button; fields for Amount (formatted + base units), Kind / reference, Payer, Payee, Token contract link, Signer link, Receipt hash + Copy, Payload hash + Copy (or "—"), Transaction link (or "—"), Signature + Copy (or "—"), and a scrollable "Stored receipt JSON" panel with "Copy JSON". For escrow receipts it also shows a "Verify delivery →" banner/button that closes the modal and navigates to `#/verify/job/<jobId>`. The modal closes via Close or clicking the backdrop (Escape is not wired).
- **Verify (row action)** — available only on escrow rows with a job id; links directly to `#/verify/job/<jobId>`. x402 rows have only View.

---

## 8. Verify delivery and x402 playground (`#/verify`, `pages/Verify.tsx`)

Reached from the nav, or with a preloaded job via `#/verify/job/<id>` (also linked from Receipts rows and the receipt modal; auto-loads that job's deliverable and runs verification once). There is no Refresh button and no polling.

### 8.1 Delivery verifier

- **Load a delivered job** — enter a positive integer job number (`placeholder "e.g. 13"`) and click **Load deliverable & verify** (disabled while the field is empty). It calls `GET /api/jobs/:id/deliverable`, fills the Payload, Delivery hash and Receipt JSON fields, then calls `POST /api/verify`. On success a note reads "Loaded job #N. You can edit the fields below to test tampering before verifying again." Errors (for example `NO_DELIVERABLE` for a job that was delivered via hash-only API or not delivered yet) appear in an error banner. Entering a non-positive/non-integer value shows "Enter a positive job number."
- **Paste a payload & receipt** — manual verification form:
  - **Payload (optional)** — raw delivered payload textarea. If present, the verifier computes SHA-256 and compares it with the receipt's delivery hash (and the provided delivery hash).
  - **Delivery hash (optional)** — 64 hex characters; checked against `receipt.delivery_hash`.
  - **Receipt JSON** — required textarea; the Verify receipt button is disabled until it has non-whitespace content. Submitting without it shows "Paste a receipt JSON document or load a job deliverable first." **The Job number field from the card above is not sent by this form**; the backend derives the job id from `receipt.job_id`.
  - **Verify receipt** — calls `POST /api/verify`. **Clear** empties payload, delivery hash, receipt JSON, result and errors, but leaves the Job number input as typed.
- **Verification result card** — shows a Valid receipt / Invalid receipt badge, "No verification yet" empty state, or a spinner. When present, it lists ten checks, each Pass / Fail / Not checked:
  1. Receipt structure
  2. Signer matches seller
  3. Ed25519 signature
  4. Payload hash matches receipt (shows the computed hash, or "No payload supplied")
  5. On-chain job found
  6. Delivery hash matches on-chain
  7. Receipt hash matches on-chain
  8. Parties / amount / spec match job
  9. Delivered-at plausible
  10. Provided delivery hash matches

  It also lists any errors, Job id, Computed payload hash + Copy, Computed receipt hash + Copy, Receipt signer link; an "On-chain job snapshot" (State, Amount, Buyer, Seller, On-chain delivery hash, On-chain receipt hash) with an "Open job #N →" link (or an error banner if the chain read failed); and the canonical signed body JSON with "Copy canonical". **A result is only `valid` when the receipt checks pass, any provided delivery hash matches, and the on-chain job was found** — a receipt with no job id or an unreachable RPC yields Invalid receipt / Not checked.

### 8.2 x402 playground

A real paid-API flow on Stellar testnet inside the Verify page: request a 402 challenge → demo buyer pays a real SEP-41 transfer → retry with `X-PAYMENT` → data + seller-signed receipt → replay gets 409. It shows a "Demo asset mode" or "Official asset mode" badge.

- **Symbol** — text input, default `BTC`, with preset buttons `BTC`, `ETH`, `SOL`. It changes the `symbol` query parameter of the premium data response (the paid resource is `/api/x402/data`).
- **Request 402 challenge** — `GET /api/x402/data?symbol=<symbol>`; expects HTTP 402 and displays the challenge. Resets any previous payment/replay state. Decreasing/disabled while any x402 request is running. Success toast shows a nonce snippet.
- **Pay with demo buyer & fetch data** — disabled until a challenge exists, while busy, after a payment for that challenge succeeded, and in official asset mode (tooltip: "Demo pay helper only works in demo asset mode"). Calls `POST /api/x402/demo-pay` (backend sends the buyer's TUSD transfer and returns an `X-PAYMENT` payload) then retries `GET /api/x402/data` with the base64 `X-PAYMENT` header. In official mode a warning line tells you to use the agent CLI with a funded wallet instead.
- **Replay payment (expect 409)** — disabled until a payment payload exists; re-sends the same `X-PAYMENT`. A 409 `X402_REPLAY` shows a success toast "Replay guard held" and the message "Rejected with HTTP 409 X402_REPLAY: …"; any other outcome is shown as an error.
- **Panel 1 · Challenge** — badge Idle or HTTP 402; when present: Resource, Network / scheme (`stellar:testnet · exact`), Price, Pay to address link, Asset contract ID, Nonce + Copy, Expires timestamp, and the raw base64 `PAYMENT-REQUIRED` header.
- **Panel 2 · Payment & receipt** — badge Idle / Transfer sent / HTTP 200; SEP-41 transfer tx link, transfer ledger, payer (buyer) address, and when paid the signed x402 receipt JSON with "Copy receipt" + `receiptHash`.
- **Panel 3 · Data & replay guard** — badge Idle / Data unlocked / 409 replay blocked / Unexpected; Pair, Signal badge (BUY / SELL / HOLD), Price, Confidence %, demo disclaimer, data tx link, receipt hash; the replay result message; and the decoded `X-PAYMENT` payload JSON with "Copy X-PAYMENT" (base64 of the payment object).
- **Error banner** — shows API errors for any x402 step (expired challenge, replay, RPC failure, etc.).

---

## 9. Agents and CLI tooling (`agents/src/`, `scripts/`, root `package.json`)

- **Buyer agent CLI** — `npm run agent:buyer` (`agents/src/buyer.ts`). Requires a live deployment (`GET /api/health` → `hasLiveDeployment: true`). Creates a job (amount `10000` base units = 0.001 TUSD, challenge window 300 s, deadline +1 h, spec `TrustLayer buyer agent demo`), funds it (policy preflight enforced server-side), polls for `Delivered` up to 60 s (12 attempts × 5 s), fetches the signed deliver receipt, verifies it locally (signature + on-chain binding), approves it to `Released`, and prints a JSON summary. Exits 0 on success, 1 on failure. Override the API with `API_BASE`.
- **Seller agent CLI** — `npm run agent:seller` (`agents/src/seller.ts`). Polls `GET /api/jobs` up to 60 s for a `Funded` job whose seller is the configured seller key; if none appears it exits 0 with a message. Otherwise delivers the deterministic payload `deliveryPayloadFor(job.id)`, verifies the returned receipt locally, and prints a JSON summary.
- **x402 demo CLI** — `npm run demo:x402` (`agents/src/x402-demo.ts`). Runs the full real testnet x402 flow with local assertions: 402 + `PAYMENT-REQUIRED` header, real SEP-41 transfer from the buyer, poll `getTransaction` up to 15 s for confirmation, paid retry with `X-PAYMENT`, receipt signature/payload/receipt-hash/header verification, then replay expecting HTTP 409 `X402_REPLAY`. Exits 0 on success, 1 on failure.
- **Seed script** — `npm run seed` (`scripts/seed.ts`). Idempotent demo seeder driving the real HTTP API: waits for `/api/health`, sets the buyer policy and allowlists the seller, creates/advances `[seed:good]` (auto-release → Released) and `[seed:bad]` (deliver mismatch → dispute → resolve 10000 bps → Refunded) marker jobs, and prints a JSON summary. Uses `API_BASE` (default `http://127.0.0.1:8787`) and `SEED_CHALLENGE_WINDOW` (default 60 s, integer ≥ 60).
- **Smoke script** — `npm run smoke` (`scripts/smoke-e2e.ts`). Verifies the seeded demo story from both the API projection and on-chain Soroban state (job states, tx hashes, receipts/timeline, policy, allowlist). Prints PASS/FAIL lines and a JSON summary; exits 1 on failure.
- **Deploy script** — `npm run deploy` (`scripts/deploy.ts`). Deploys/initialises contracts per the deploy script; not needed for UI judging.
- **Local CI** — `npm run ci` (`scripts/ci.mjs`). Runs backend typecheck + tests, agents typecheck + tests, frontend typecheck + build, and contract tests (contract tests are skipped with a notice only when no cargo toolchain exists). Prints a summary table and exits non-zero on failure.
- **Contract helper** — `scripts/contracts.mjs` (`npm run build:contracts`, `npm run test:contracts`).
- **Judge convenience script** — `npm run judge` (`scripts/judge.mjs`). Default mode is read-only: checks Node >= 24, required files, testnet contract IDs and installed dependencies, probes `GET /api/health`, then prints the walkthrough and docs paths. `npm run judge -- --live` requires a reachable API and runs `npm run seed` then `npm run smoke`. `npm run judge -- --help` prints usage.

---

## 10. HTTP API reference (`backend/src/server.ts`, `backend/src/routes/*.ts`)

Base URL default `http://127.0.0.1:8787`. All routes are CORS-enabled. Errors return `{ success: false, error, code?, details? }` with HTTP 400/404/409/422/502/503/504/500 as applicable. There is no authentication on any route.

### Health and metadata

- `GET /api/` — minimal status: `network`, `escrowId`, `policyId`, `token` (token name).
- `GET /api/health` — `status`, `network`, `assetMode` (`demo` | `official`), `escrowId`, `policyId`, `token` (name), `hasLiveDeployment`, `ephemeralRoles[]`, `indexerCursor` (or null), `roles { owner, buyer, seller, arbiter }`.

### Jobs (`/api/jobs`)

- `POST /api/jobs` — create a job on-chain and in SQLite. Body: `amount` (required, safe integer base units > 0 and ≤ i128 max; strings/numbers accepted), optional `spec` or `specHash` (64 hex), `buyer`, `seller`, `arbiter` (valid `G…` Ed25519 public keys), `token` (valid `C…` contract id or `G…` address), `deadline` (safe-integer unix seconds in the future; default now + 3600), `challengeWindow` (integer 60–2,592,000 s; default 300). Missing buyer/seller/arbiter default to the server-held demo keys. Invalid input returns 400 (`INVALID_ADDRESS`, `INVALID_AMOUNT`, or a plain validation error) before any chain call. Returns `jobId`, `hash`, `txHash`, `ledger`, `job`, and records a `create` receipt row.
- `GET /api/jobs` — list stored jobs.
- `GET /api/jobs/:id` — one job (404 if missing).
- `POST /api/jobs/:id/fund` — validates local state (`Created`, else 409 `INVALID_STATE`) and deadline (422 `DEADLINE_PASSED`), then runs the on-chain policy preflight if `policyId` and a chain `checkSpend` exist. Preflight codes other than 0 and 1 return HTTP 422 `POLICY_REJECTED` with `details.policyCode`, `policyError`, `reason` and no transaction; code 1 (NoPolicy) is deliberately allowed for legacy agents without a policy. On success submits `fund`, sets `Funded`, records a `fund` receipt.
- `POST /api/jobs/:id/deliver` — body either `{ payload }` (server hashes it with SHA-256, builds and signs an ed25519 seller receipt, computes the receipt hash, stores the deliverable off-chain) or explicit `{ deliveryHash, receiptHash }` (both 64 hex; no deliverable is stored). Submits `deliver`, sets `Delivered`, records a `deliver` receipt, and returns `deliveryHash`, `receiptHash`, `receipt`.
- `POST /api/jobs/:id/approve` — releases escrow to the seller → `Released`; records an `approve` receipt; sets `sellerPayout = amount`, `buyerRefund = "0"`.
- `POST /api/jobs/:id/auto-release` — releases after the challenge window (contract enforces the window) → `Released`; records an `autoRelease` receipt.
- `POST /api/jobs/:id/dispute` — body `reason` (string, hashed) or `reasonHash` (64 hex) → `Disputed`; records a `dispute` receipt.
- `POST /api/jobs/:id/resolve` — body `buyerRefundBps` required number/string integer 0–10000 (booleans/objects/arrays rejected with 400 before the chain call); arbiter split. State becomes `Refunded` at 10000, `Released` at 0, otherwise `Resolved`; returns `buyerRefund`, `sellerPayout`; records a `resolve` receipt.
- `POST /api/jobs/:id/cancel` — cancels the job → `Cancelled`; records a `cancel` receipt.
- `POST /api/jobs/:id/expire` — expires an unfunded job after its deadline → `Refunded` (full buyer refund); records an `expire` receipt.
- `GET /api/jobs/:id/timeline` — returns `events` (raw) and `timeline` (indexed on-chain events for the job).
- `GET /api/jobs/:id/receipts` — receipt ledger rows for the job.
- `GET /api/jobs/:id/receipts.csv` — RFC 4180 CSV (`text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="job-<id>-receipts.csv"`).
- `GET /api/jobs/:id/deliverable` — stored payload + signed receipt (`404 NO_DELIVERABLE` when none was stored, e.g. hash-only delivery).
- `GET /api/jobs/:id/onchain` — live Soroban `get_job` snapshot (`503 NOT_SUPPORTED` if the chain adapter lacks `getJob`).
- `POST /api/verify` — delivery verifier. Body: `receipt` object or `receiptJson` string (at least one required), optional `payload`, `deliveryHash` (64 hex), `jobId`. Returns `valid`, `jobId`, `checks` (see §8.1), `errors[]`, `canonical`, `computedPayloadHash`, `computedReceiptHash`, `receipt`, `onChain`, `onChainError`, `onChainChecked`.

> State-transition guards for `approve`, `auto-release`, `dispute`, `resolve`, `cancel` and `expire` are **not** re-checked in the backend route; the escrow contract rejects invalid transitions and the error is returned/displayed as a toast. Only `fund` checks local state and deadline first.

### Receipts ledger

- `GET /api/receipts?kind=escrow|x402` — all receipt rows, optionally filtered by kind (`400` for any other `kind`).
- `GET /api/receipts.csv?kind=escrow|x402` — RFC 4180 CSV export, same kind validation. Header columns: `id, kind, jobId, payer, payee, amount, token, payloadHash, receiptHash, txHash, verified, createdAt, canonical`. (The HTTP `Content-Disposition` filename is always `trustlayer-receipts.csv`; the UI renames the download per kind.)

### Policies (`/api/policies`)

- `GET /api/policies/:agent` — read the on-chain policy (`404 NO_POLICY` if none).
- `PUT /api/policies/:agent` — create/update policy with `perTxCap`, `dailyCap` (decimal strings, 7 decimals), optional `allowlistOnly` (default false) and `token` (default configured token). Signed by the server-held owner key; returns `hash`, `ledger`, `result`.
- `POST /api/policies/:agent/pause` — body `{ paused: true|false }` (default true) → tx `hash`/`ledger`.
- `GET /api/policies/:agent/allowlist` — local projection of allowlist changes recorded through this backend (`{ seller, allowed, updatedAt }[]`).
- `POST /api/policies/:agent/allowlist` — body `{ seller, allowed?: boolean }` (default true); submits the on-chain change, reads back the actual value, stores it in the local projection, returns tx `hash`/`ledger`.
- `POST /api/policies/simulate` — body `{ agent, seller, amount }`; runs the on-chain `check_spend` dry-run and returns `allowed`, `code`, `name`, `reason`, `policy`, `amount`, `allowlisted`, `paused`, `perTxCap`, `dailyCap`, `spentToday`, `projectedSpentToday`, `remainingDaily` (null if no daily cap), `projectedRemainingDaily`, `wouldResetDailyWindow`, `dayStart`, `ledger`, `evaluatedAt`.
- Policy codes: 0 OK, 1 NoPolicy, 2 Paused, 3 InvalidAmount, 4 PerTxCapExceeded, 5 SellerNotAllowed, 6 DailyCapExceeded, 7 NotOwner, 8 InvalidCaps, 9 AlreadyInitialized, 10 NotInitialized.

### x402 paywall (`/api/x402`)

Defaults from config: price `500000` base units (0.05 TUSD), resource `/api/x402/data`, challenge TTL 600 s, network `stellar:testnet`, scheme `exact`, x402Version 1.

- `GET /api/x402/data?symbol=BTC` (alias `GET /api/x402/challenge`) — without `X-PAYMENT`: returns HTTP 402 with `code: PAYMENT_REQUIRED`, a `challenge` object (resource, network, scheme, asset, assetCode, assetDecimals, amount, payTo, nonce, expiresAt, maxTimeoutSeconds) and a base64 JSON `PAYMENT-REQUIRED` response header. With `X-PAYMENT` (base64 JSON `{ scheme, network, txHash, from, nonce }`): validates the header (`400 X402_BAD_PAYMENT`), looks up the nonce (`402 X402_CHALLENGE_UNKNOWN`), rejects a used challenge (`409 X402_REPLAY`), rejects an expired one (`402 X402_CHALLENGE_EXPIRED`), checks resource/config match (`400 X402_RESOURCE_MISMATCH` / `X402_CHALLENGE_MISMATCH`), rejects a reused tx (`409 X402_REPLAY`), fetches the transaction and verifies it is a successful SEP-41 `transfer` of the exact amount from `from` to `payTo` on the configured token (`402` with an `X402_TX_*` code on any mismatch). On success it records the payment and a verified `x402:<txHash>` receipt, marks the challenge used, and returns 200 with `data` (demo market signal), `receipt`, `txHash`, `ledger`, `explorerUrl`, `receiptHash` and an `X-PAYMENT-RESPONSE` header containing the base64 receipt. `503 NOT_DEPLOYED` when token or seller key is missing.
- `POST /api/x402/demo-pay` — body `{ nonce }` (32 hex chars). **Demo asset mode only**; returns `403 DEMO_ONLY` in official mode. Sends the configured buyer's real token transfer for an existing, unused, unexpired challenge and returns `payment` (`{ scheme, network, txHash, from, nonce }`), `txHash`, `ledger`, `from`, `nonce`, `explorerUrl`. Errors: `400 X402_BAD_NONCE`, `404 X402_CHALLENGE_UNKNOWN`, `409 X402_REPLAY`, `402 X402_CHALLENGE_EXPIRED`, `400 X402_CHALLENGE_MISMATCH`, `503 NOT_SUPPORTED` if the adapter has no `transferToken`.

Unmatched routes return 404.

---

## 11. Mobile / responsive layout (`docs/screenshots/08-mobile-overview.png`, `09-mobile-receipts.png`)

- **Top bar + horizontal nav** — below 1024 px the sidebar is replaced by a sticky top bar with the brand, a network badge and a horizontally scrollable nav row.
- **Stacked cards** — summary cards stack into one column; job cards stack into one column; job detail columns stack; Policies stacks the main column above the allowlist/demo cards.
- **Receipts table** — remains a wide table inside a horizontal scroller; on a phone only the first columns (Kind, Receipt id, start of Job/resource) are visible until you scroll the table sideways. The "Download CSV" button remains visible above the table.
- **Toasts** — span the bottom of the viewport on small screens.
- **x402 playground** — panels stack vertically; buttons wrap onto multiple lines.
- **Screenshots** — `08-mobile-overview.png` (390×3159) and `09-mobile-receipts.png` (390×2814) show the mobile Overview and Receipts pages at a captured moment (note their numbers differ from desktop captures because they were taken at different times).

---

## 12. Known gaps, dead controls and caveats

Honest list of everything found dead, disabled, inconsistent or unverified while inspecting the code:

| Item | Status | Detail |
| --- | --- | --- |
| `#/jobs/<non-numeric>` and unknown routes | **Resolved 2026-12-31** | `App.tsx` now shows an accurate "Invalid job id" / "Page not found" empty state instead of the stale "This surface is next in the build queue" copy. |
| Policies "How funding checks work" code legend | **Resolved 2026-12-31** | Copy corrected to 2 paused, 3 invalid amount, 4 per-tx cap, 5 seller not allowlisted, 6 daily cap, and no longer claims contract-side enforcement. |
| Allowlist editor | **Partial** | Lists only local projection entries written through this backend DB; pre-existing on-chain allowlist entries are invisible and cannot be revoked from this UI. The simulator checks the live contract. |
| Simulator vs fund preflight for code 1 (NoPolicy) | **Inconsistent by design** | Simulator labels code 1 as Rejected (`allowed: false`), while the backend fund preflight allows code 1 as a legacy fallback. |
| Receipts "Download CSV" | **Limitation** | Follows the kind tab but ignores the search box; the on-screen summary does apply search. |
| Jobs "Spend guardrail" summary | **Limitation** | Always reads the policy for the newest job's buyer; with zero jobs it shows no policy even if one exists. Refreshes on the 6 s job poll only. |
| Create job modal / Receipt modal | **Limitation** | Neither closes with Escape; Create job also ignores backdrop clicks (use × / Cancel). |
| Verify "Load deliverable & verify" | **Conditional** | Returns `NO_DELIVERABLE` for jobs delivered via explicit hashes or not yet delivered (payload-based deliveries via the UI or seller CLI store a deliverable). |
| Verify manual form | **Limitation** | Requires Receipt JSON; the Job number field is not submitted by this form (job id comes from `receipt.job_id`); "Clear" leaves the Job number field untouched; a receipt with no job id can never be `valid` because on-chain lookup is required. |
| x402 "Pay with demo buyer & fetch data" | **Disabled in official mode** | Intentionally disabled with tooltip/warning when `assetMode !== "demo"`; use `npm run demo:x402` with a funded wallet instead. Also disabled after a successful payment until a new challenge is requested (button title "Challenge already consumed"). |
| Replay button | **Disabled until paid** | Needs a payment payload from a completed demo pay; cannot be used standalone. |
| Escrow on-chain policy hook | **Backend-only enforcement** | Per README/source comments, escrow `fund()` does not call the policy contract yet; policy enforcement is a backend preflight before submitting `fund` (fail-closed at the API boundary with a TOCTOU window between preflight and `fund`). |
| API authentication | **None** | Any client can mutate policies/allowlists, drive jobs and use the demo-pay helper. Policy mutations use the server-held testnet owner key. Do not expose publicly or use with real funds. |
| Hosted deployment | **Public demo tunnel** | Live demo: https://9ionwp-ip-105-117-21-169-free.tunnelmole.net/ (temporary HTTPS tunnel to local API + web app; `/api` proxied to `127.0.0.1:8787`). Run locally for a durable instance. |
| `07-x402-playground.png` screenshot | **Capture artifact** | Shows a mid-scroll sidebar/overlay duplication and clipped x402 card from the capture process, not a UI feature. |
| `04-policies.png` screenshot | **Pre-fix capture** | Captured 2026-12-29 before the 2026-12-31 Policies copy fix, so the static "How funding checks work" card in the screenshot still shows the old code legend; the current UI source shows the corrected codes. |
| Live verification | **See `docs/QA.md`** | The feature inventory was verified from source and existing screenshots; a separate live testnet QA run (seed/smoke twice, x402, verifier, receipts/CSV, simulator, error surfaces, indexer lag) is recorded in `docs/QA.md` and `docs/EVIDENCE.md`. |

---

## 13. Guided tour

Open **`docs/tour/onboarding.html`** (double-click; fully self-contained, embeds all nine screenshots as base64 PNGs, works offline, and performs no network requests or mutations). It walks through the Dashboard, Jobs list, job detail, Policies, simulator, Receipts, Verify, x402 playground, mobile views, and finishes with links to the README and repository.
