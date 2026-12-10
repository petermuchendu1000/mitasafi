# Automatic deposit refund tracking

Once the landlord authorizes a refund, the **Deposit refund** page shows the reference linked to the agreed amount. A scheduled monitor searches that landlord’s Palpluss B2C history for the exact reference. It tracks a payout initiated through the approved sending system, then uses the existing reconciliation checks to match the signed-in merchant’s transfer and wallet entry. The monitor calls only Palpluss GET endpoints. [Palpluss transaction list](https://docs.palpluss.com/api-reference/transactions/list) · [Palpluss transaction details](https://docs.palpluss.com/api-reference/transactions/get)

## What each status means

- **No payout found** means a completed bounded search of the configured merchant credential found no matching payout at the time shown. An empty match, partial results, search failure or ambiguous records cannot clear an earlier attempt for retry.
- **Payout in progress** means Palpluss reported a matching transfer or that its terminal result is waiting for independent wallet proof. The monitor does not mark the deposit as refunded at this point.
- **Refund sent** means the saved authorization, merchant, destination, amount, currency, receipt and wallet debit matched. The original receipt becomes available to authorized parties. Recently confirmed transfers remain eligible for reversal checks. A reversal requires the original transfer identity and the corresponding return of wallet principal. [Wallet history](https://docs.palpluss.com/api-reference/account/wallet-history)
- **Needs review** means the observations cannot safely confirm or clear the authorization. Checking failures never downgrade a previously found or ambiguous payout to absent. A landlord cannot cancel the authorization while a check is claimed or a matching transfer is still being verified. If no provider payout has started, cancellation only changes the authorization in MitaSafi.

## Set up the worker

Apply migration `20261210010000`. Set the private server variable `DEPOSIT_REFUND_MONITORING_ACCOUNTS` to a JSON array of up to eight distinct `merchantId` and `apiKey` pairs. Use the approved merchant UUID registered for each landlord and a separate live Palpluss MCP key scoped exactly to `transactions:read` and `wallets:read`. The platform collection key and reused credentials are rejected. Credentials never enter the app UI or scheduled job output. [Palpluss scoped keys](https://docs.palpluss.com/guides/mcp-keys)

Verify each key and merchant UUID belong to the same account during provisioning. The key metadata identifies the key and its permissions. A positive payout match also requires the transaction’s own merchant UUID. An empty history cannot independently confirm who owns the credential. [Palpluss key metadata](https://docs.palpluss.com/api-reference/account/api-key)

The browser status and worker use the same server-side database. Configure the existing GitHub Actions secrets `SITE_URL` and `CRON_SECRET`, and enable the repository variable `DEPOSIT_REFUND_MONITORING_ENABLED=true` for the scheduler. A bearer-protected `POST /api/cron/deposit-refund-monitoring` checks up to two eligible authorizations per configured merchant per run, with per-record backoff and expiring claims. Cron output contains aggregate counts only. The separate signed evidence endpoint from Phase 13 remains available for configured deployments.

A search reads up to five pages of 100 B2C transactions when the provider transaction ID is unknown. Multiple exact references or a scan that cannot finish are held safely. On busy merchant accounts, use the approved connector to report a known provider transaction ID when records exceed this window. New authorizations are tracked for 30 days. Completed transfers are checked for up to 45 days after confirmation while the association and source remain eligible.

In isolated staging, exercise a missing result, pending payout, amount mismatch, duplicate reference, verified success, replay, reversal, revoked key and wrong merchant. Use a mocked provider for tests. Before enabling a merchant in production, confirm the key scope and that authenticated transaction and wallet responses provide the fields required by reconciliation. Keep payout approval and dispatch in the separate approved system. [Palpluss B2C requirements](https://docs.palpluss.com/api-reference/b2c/payout)
