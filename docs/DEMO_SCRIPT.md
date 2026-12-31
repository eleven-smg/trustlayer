# TrustLayer Demo Script (P7-T1)

**Runtime:** 2:30-2:45 (under 3:00 limit)
**Format:** 1920×1080 H.264 video + AAC audio, narrated with Windows SAPI voice "Zira".
**Recording setup:** Vite dev server at `http://127.0.0.1:5180` proxying to backend `http://127.0.0.1:8801`, 1440×810 viewport captured at 1920×1080.

## Timed Demo Script

| # | Time | Screen | Narration / caption | On-screen proof |
|---|------|--------|---------------------|-----------------|
| 1 | 0:00–0:10 | Title card | "TrustLayer. Policy-gated escrow, verifiable delivery receipts and an x402 paywall for AI agents on Stellar." | Title card: STELLAR TESTNET DEMO / TrustLayer / contract IDs |
| 2 | 0:10–0:25 | Overview (`#/`) | "TrustLayer opens with a guided judge checklist: 1 Set a spend guardrail, 2 Create and fund escrow, 3 Deliver with signed receipt, 4 Verify the receipt, 5 Pay an x402 call, 6 Export the ledger." | Guided judge checklist card with 7 numbered steps |
| 3 | 0:25–0:38 | Jobs list (`#/jobs`) | "Open Jobs to see escrowed work with live on-chain transaction links to Stellar explorer." | Jobs page showing #14 Released, #15 Delivered, #16 Resolved with tx links |
| 4 | 0:38–0:50 | Job #16 detail (`#/jobs/16`) | "Job 16 was disputed with a 25 percent refund and 75 percent payout to the seller." | Resolved job #16, 2500/7500 split, dispute reason, lifecycle timeline |
| 5 | 0:50–1:02 | Policies (`#/policies`) | "The Policies page shows spend caps, seller allowlist, pause switch and an on-chain dry-run simulator." | Buyer policy card, dry-run simulator inputs, pause toggle |
| 6 | 1:02–1:14 | Policies simulator | "Run the simulator: allowlisted seller GB4WG...LXUE with 0.001 TUSD returns Allowed code 0 OK." | Simulator result page with ledger 6538267, projected daily usage bar |
| 7 | 1:14–1:28 | Verify (`#/verify/job/14`) | "Verify auto-loads job 14 and checks: receipt structure, signature, payload hash, on-chain job, all 10 checks Pass." | "Valid receipt" badge, 10 checkmarks, on-chain snapshot details |
| 8 | 1:28–1:40 | x402 playground | "Request 402 challenge: HTTP 402 with 0.05 TUSD price, nonce, and PAYMENT-REQUIRED header." | Challenge panel showing HTTP 402, 500000 amount, nonce 3cfd99b3... |
| 9 | 1:40–1:55 | x402 playground & receipts | "Pay with demo buyer: real TUSD transfer, HTTP 200 data unlocked, receipt signed. Replay blocked with HTTP 409. Filter receipts to x402 tab and download CSV." | "Data unlocked" with HTTP 200, 409 replay blocked notification, x402 tab with 5 rows, CSV button |

## Fallback Shots

If testnet RPC is unavailable during recording:

1. Use existing screenshots in `docs/screenshots/` (01-overview.png through 07-x402-playground.png)
2. Use offline guided tour `docs/tour/onboarding.html` (self-contained, 4.5MB with embedded PNGs)
3. Reference live tx hashes in `docs/EVIDENCE.md` for on-chain proof

## Script Source

- Storyboard: `.demo-video-work/storyboard.json`
- URL: `http://127.0.0.1:5180/#/`
- Viewport: 1440×810
- Voice: Zira (SAPI), rate: -1