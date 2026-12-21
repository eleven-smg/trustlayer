# BACKLOG (post-v1.0 ideas — do NOT build before v1.0 ships)

- **2-of-3 arbiter quorum** with commit/reveal votes and slashing bond.
- **Reputation contract**: per-seller delivery score derived from receipts; buyer-side trust score.
- **TLSNotary / zkTLS attestation adapter**: prove an HTTPS response was real; plug into
  `delivery_hash` as `attestation_hash` with a verifier registry.
- **MCP server** exposing `create_job`, `deliver`, `check_policy`, `pay_x402` tools to any agent.
- **MPP adapter**: map our 402 challenge to `WWW-Authenticate: Payment` and receipts to MPP receipt
  format; interop tests against a reference MPP client.
- **Official x402 facilitator** integration (verify/settle via facilitator instead of self-facilitate).
- **Streaming payments** (per-token/per-second) on top of escrow for long-running agent work.
- **Multi-token policies** (per-asset caps) and FX-aware daily caps.
- **Webhooks + Slack/Telegram alerts** when a policy rejects or a dispute opens.
- **Seller staking** as dispute collateral; auto-slash on arbiter refund.
- **On-chain receipt registry** (separate contract) for third-party audit without our backend.
- **Freighter/wallet-kit connect** for real user keys instead of embedded demo signers.
- **Mainnet readiness**: audit, fee model, upgrade/migration strategy, admin multisig.
- **Formal verification** of escrow state machine (Kani / TLA+ model).
- **Load/perf**: indexer backfill, pagination, websocket push instead of polling.
