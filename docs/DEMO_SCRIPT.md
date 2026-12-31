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
| 9 | 1:40–1:55 | x402 playground | "Pay with demo buyer: real TUSD transfer, HTTP 200 data unlocked, receipt signed. Replay blocked with HTTP 409." | "Data unlocked" with HTTP 200, replay button shows 409 replay blocked notification |
| 10 | 1:55–2:15 | Receipts (`#/receipts`) | "The Receipts ledger lists all escrow and x402 payments. Click the x402 tab to filter, then Download CSV." | x402 tab selected, 5 rows of x402 payments, Download CSV button visible |
| 11 | 2:15–2:30 | Outro card | "TrustLayer. github.com/eleven-smg/trustlayer" | Outro card: TRY IT / TrustLayer / repo URL |

## Live Testnet Transaction Proof (Job 14)

- **Create tx:** `0f18797c44a66e3ab0b871e0bc34dd3019d06de2432160a2f61c79cec305be76` (ledger 6499123)
  - https://stellar.expert/explorer/testnet/tx/0f18797c44a66e3ab0b871e0bc34dd3019d06de2432160a2f61c79cec305be76
- **Fund tx:** `9b6da477b43a486538083ddffa2894c7e857a6d08b7717c25a7796ab3225e5f9`
  - https://stellar.expert/explorer/testnet/tx/9b6da477b43a486538083ddffa2894c7e857a6d08b7717c25a7796ab3225e5f9
- **Deliver tx:** `4a0de732986dd7564c962819cfc79ca26aee495cb8772f01ae12b08f55a5699e`
  - https://stellar.expert/explorer/testnet/tx/4a0de732986dd7564c962819cfc79ca26aee495cb8772f01ae12b08f55a5699e
- **Approve tx:** `ff0d27f9a858594d857e45d7e8a1194f61ee74c05deb7d845efe52a4e1d84161`
  - https://stellar.expert/explorer/testnet/tx/ff0d27f9a858594d857e45d7e8a1194f61ee74c05deb7d845efe52a4e1d84161

## Live Testnet Transaction Proof (Job 16)

- **Create tx:** `5bbfe5b77dabe95ebaa1f44d6fe848a59afbd43ac5848871c8564678f0d34d92`
- **Fund tx:** `4f2e3c31156095f3e1b2f100e072ed999d37cd7bfef8cb7b2cf58dcc34fc33f2`
- **Deliver tx:** `06b56946e88f088393362b44e22692db11df8b30016f15044fdf2907c1e1a349`
- **Dispute tx:** `2cbf5f57f3c29a57921fd6681d03ce2e167998c20c37873bb3dc6cbc2a452093`
- **Resolve tx:** `c3232b53c80efd34f55a753c1bf972f78040ba6da82baf77fd978ac533799962`

## x402 Payment Proof

- **Real TUSD transfer tx:** `bafaac2610ce96bc6e3237d333358306662b2a337bf47818528e97d1534f053a` (ledger 6506391)
  - https://stellar.expert/explorer/testnet/tx/bafaac2610ce96bc6e3237d333358306662b2a337bf47818528e97d1534f053a
- **Demo buyer payment tx:** `4a2d029bdcc12cc752c41f1e553c51ba218b6fb4d624b00a3cf0730c8073de84` (ledger 6508757)
  - https://stellar.expert/explorer/testnet/tx/4a2d029bdcc12cc752c41f1e553c51ba218b6fb4d624b00a3cf0730c8073de84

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