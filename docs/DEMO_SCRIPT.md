# TrustLayer Demo Video Script (P7-T1)

**Runtime:** 1:57 (117 s) — under the 3:00 limit.
**Format:** 1920×1080 H.264 video + AAC audio, narrated with Windows SAPI voice "Zira".
**Recorded video:** [`docs/assets/trustlayer-demo.mp4`](assets/trustlayer-demo.mp4) (also available at repo root as `demo-video.mp4`).
**Title card asset:** [`docs/assets/title-card.png`](assets/title-card.png).
**Recording setup:** Vite build served at `http://127.0.0.1:5181`, isolated backend with the seeded testnet data (Jobs #14, #16, #17, #18 and the x402 playground), 1440×810 viewport captured at 1920×1080. Every scene is a real screen capture of the shipped UI — no mocked or recreated screens.

## Scene list and narration

The narration text below is exactly the caption voiced in each segment of the recorded video. Timings are measured from the final MP4.

| # | Time | Screen | Narration / caption | On-screen proof |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:11 | Title card | "TrustLayer. Policy-gated escrow, verifiable delivery receipts and an x402 paywall for AI agents." | Title card: STELLAR TESTNET DEMO / TrustLayer / subtitle |
| 2 | 0:11–0:22 | Dashboard (`#/`) | "TrustLayer opens with a guided judge checklist for escrow jobs, spend guardrails, receipts and x402 payments." | Guided judge checklist card, deployment summary, recent jobs |
| 3 | 0:22–0:30 | Jobs list (`#/jobs`) | "Open Jobs to see escrowed work with live on-chain transaction links and settlement states." | Jobs page with state badges, tx links, summary cards |
| 4 | 0:30–0:41 | Job detail (`#/jobs/16`) | "Job 16 was disputed by the buyer and resolved by the arbiter with a 25 percent refund and 75 percent payout." | Resolved job #16, 2500/7500 split, lifecycle timeline and event log |
| 5 | 0:41–0:51 | Policies (`#/policies`) | "The Policies page shows the buyer spend cap, seller allowlist, pause switch and an on-chain dry-run simulator." | Buyer policy card (caps, allowlist, pause), simulator controls |
| 6 | 0:51–1:01 | Policies simulator | "Run the simulator to test a spend against the buyer policy on the Soroban contract before any funds move." | Click "Run dry-run simulation"; decoded allowed/code/reason result |
| 7 | 1:01–1:11 | Verify (`#/verify/job/14`) | "Verify auto-loads job 14 and checks the seller signature, payload hash and on-chain delivery record, all passing." | "Valid receipt" with all granular checks passing |
| 8 | 1:11–1:19 | x402 playground | "Request a 402 payment challenge from the premium data endpoint." | Click "Request 402 challenge"; HTTP 402 challenge panel |
| 9 | 1:19–1:27 | x402 playground | "The demo buyer pays testnet TUSD on-chain and unlocks the data with a seller-signed receipt." | Click "Pay with demo buyer"; HTTP 200 data, transfer tx and receipt |
| 10 | 1:27–1:37 | x402 playground | "Replaying the exact same payment is rejected with HTTP 409 by the x402 replay guard." | Click "Replay payment"; "409 replay blocked" |
| 11 | 1:37–1:48 | Receipts (`#/receipts`) | "The Receipts ledger lists every escrow and x402 proof with hashes, transaction links and one-click CSV export." | Receipts summary cards, ledger table, JSON modal / CSV action |
| 12 | 1:48–1:57 | Outro card | "TrustLayer. github.com/eleven-smg/trustlayer" | Outro card: TRY IT / TrustLayer / repo URL |

Total: **1:57**.

## Verification (2026-12-31)

- `ffprobe`: duration **117.181333 s** (1:57), video **h264 1920×1080**, audio **aac**; file size 6,273,428 bytes.
- `docs/assets/trustlayer-demo.mp4` is byte-identical to root `demo-video.mp4` (SHA-256 match); `docs/assets/title-card.png` is 1920×1080.
- Audio level check: mean −23.9 dB, max −5.3 dB (audible narration, no clipping).
- Spot-checked frames at 0:02 (title card), 1:06 (Step 6/10, Verify job #14 valid receipt + x402 playground), 1:40 (Step 10/10, Receipts ledger 17 receipts), 1:55 (outro). Burned-in captions match the storyboard and the table above.
- The video is committed in the repository only — it has **not** been uploaded to an external video host.

## Claims checklist (every spoken claim is shown on screen)

- Policy-gated escrow, receipts, x402 paywall → Dashboard checklist (scene 2), Jobs/Job 16 (scenes 3–4), Verify (scene 7), x402 402→200→409 (scenes 8–10).
- Spend caps, allowlist, pause, dry-run simulator → Policies page (scenes 5–6).
- Signed delivery receipt verified → Verify page "Valid receipt" checks (scene 7); receipt hashes in Receipts (scene 11).
- x402 replay guard → HTTP 409 replay blocked in x402 playground (scene 10).
- Receipts ledger + CSV export → Receipts ledger page (scene 11).

## Fallback shots (offline / no testnet)

If the network or testnet RPC is unavailable during a live re-recording:

1. Use the committed screenshots in `docs/screenshots/` (`01-overview.png` … `09-mobile-receipts.png`) as static scenes; they were captured from the same seeded UI state.
2. Use the offline guided tour `docs/tour/onboarding.html`; it embeds the same nine screenshots and works with no network.
3. For CLI proof without the UI, run the local `npm run judge` (read-only readiness + walkthrough) and show `docs/QA.md` evidence (seed/smoke logs and testnet tx hashes).
4. Never replace a live shot with a mocked or fabricated transaction; if a live tx is unavailable, show the existing verified tx hash in `docs/EVIDENCE.md` or label the shot as static screenshot.

## Re-recording notes

- Script/storyboard source used for the recording: `.demo-video-work/storyboard.json` (temporary build workspace, not committed). Capture target was the seeded local UI at `http://127.0.0.1:5181/#/` and the same 10-step flow; the data set is the one documented in `docs/EVIDENCE.md` sections 13–16 (jobs #14, #16).
- To rebuild assets from the repo: start the API (`npm run dev:api`) and web UI (`npm run dev:web`), seed (`npm run seed`) or use the existing testnet DB, then repeat the scenes above. Keep the video under 3:00 and check that every claim stays visible on screen.
- No secrets or private keys appear in the video or in this script.
