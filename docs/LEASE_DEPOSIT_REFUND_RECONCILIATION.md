# Deposit refund reconciliation

When an authorized refund is paid through the approved landlord’s Palpluss B2C account, its transaction and the corresponding movement of B2C principal can confirm it in MitaSafi. **Refund sent** appears only after both pieces of evidence match. The tenant and landlord can view or download a private receipt. Operators can see exceptions in **Payouts → Deposit refund funding → Refund payment review**. This workflow observes payouts. The sending account and approval process remain in the separate payout system.

## Match a payout

- The landlord’s authorization shows a unique reference in the form `DF-<authorization UUID>`. Carry this reference into any separately approved payout. The agreed statement, amount, currency, approved merchant, and verified tenant destination must match. The phone used to pay the original deposit does not establish the refund destination.
- A confirmed payout records one refund principal entry and reduces the held deposit balance by that amount. Agreed deductions remain held until their accounting is recorded separately. The payout is classified as a deposit refund and stays separate from rent collections and tax statements.
- An exact replay returns the saved result without posting twice. A changed authorization, destination, source, deposit, duplicate identity or additional transfer goes to review. A paired reversal restores the prior held balance when the accounting can be safely matched. If the balance cannot be safely restored, the review record flags it. The historical receipt remains available with a review banner.
- Both parties receive in-app updates with private links. The admin inbox shows the statement and transaction references and the accounting outcome. The notification and review views omit the full phone number, wallet entry and key material.

## Read-only connector

The standalone helper in `src/lib/payments/palpluss-deposit-refund-evidence.ts` exports `deliverPalplussDepositRefundEvidence`. Run it in a dedicated worker against payout transaction IDs received from the approved payout system. The request includes `authorizationId`, `merchantId`, `transactionId`, and the observed `status` (`SUCCESS` or `REVERSED`). When a reversal lacks the original receipt, provide `originalReceipt` from a prior verified transfer. Use a live merchant-specific Palpluss MCP key scoped exactly to `transactions:read` and `wallets:read`. The worker checks key mode and identity before and after its reads. [Palpluss scoped key permissions](https://docs.palpluss.com/guides/mcp-keys)

The worker reads the transaction and matches a B2C wallet principal entry under the same credential. It requires exact merchant, transaction, amount, currency, reference, receipt and timestamps. A successful transfer requires a matching `B2C_WITHDRAWAL` debit. A reversal requires a matching return of principal in B2C wallet history. The service wallet covers fees and is a separate account. The worker returns unverified when provider evidence is missing, ambiguous, or marked test. Some public response examples omit the receipt. Validate the fields returned by the approved merchant before enabling the worker. [Get transaction](https://docs.palpluss.com/api-reference/transactions/get) · [Wallet history](https://docs.palpluss.com/api-reference/account/wallet-history) · [Palpluss lifecycle](https://docs.palpluss.com/guides/transaction-lifecycle)

The only POST from the worker goes to MitaSafi’s exact HTTPS endpoint `/api/payments/deposits/refund-evidence`. The endpoint accepts up to 4 KiB and verifies `X-Deposit-Refund-Timestamp` (Unix seconds, ±300 seconds) and `X-Deposit-Refund-Signature` (`v1=<hex>`, HMAC-SHA256 of `v1.<timestamp>.<raw JSON>`). Configure the same random 32-byte base64 `DEPOSIT_REFUND_EVIDENCE_SECRET` on the receiving deployment and its approved worker. Store it separately from provider credentials.

The endpoint acknowledges a confirmed or exact repeated delivery with `204`. A `202` acknowledgment means review was recorded. A conflict requires investigation. Retry transient failures with the same event identity and a fresh signature. The worker keeps the evidence payload private and avoids returning provider error bodies.

Deployments can also [find and reconcile refunds automatically](LEASE_DEPOSIT_REFUND_MONITORING.md) using the merchant’s read-only Palpluss credential, without supplying each transaction ID to the external connector.

## Rollout

Apply `20261208105900` through `20261208106200`. Verify the merchant-specific read-only key and prove the required provider fields from an approved test environment. Validate success, replay, owner and tenant access, a changed destination, reversal, and the admin review inbox using isolated synthetic evidence. Enable the connector only once it can associate each transaction with a known authorization and the correct merchant. Dispatching refunds inside MitaSafi still depends on a provider-confirmed way to select and verify the landlord’s payout wallet.
