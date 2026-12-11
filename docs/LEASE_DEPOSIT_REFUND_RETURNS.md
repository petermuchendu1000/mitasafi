# Deposit refunds returned before delivery

Palpluss may return the principal of a failed M-Pesa payout to the landlord's B2C wallet. The deposit refund remains due to the renter. MitaSafi checks provider records automatically, closes the verified returned attempt, and shows the landlord when they can review and authorize a fresh attempt.

## What the renter and landlord see

- The renter sees that the payout was returned before it reached them and that their refund is still due.
- The landlord sees the same outcome and can review another attempt once the payout account, recipient and agreed amount are current. Saving that approval creates a distinct reference for the approved payout system.
- Missing or conflicting evidence keeps the payout under review. A prior confirmed payment and its later reversal continue through the existing receipt and reconciliation workflow.

Operators can see returned attempts and open monitoring exceptions under **Payouts → Deposit refund funding → Refund payment review → Automatic tracking**. This view shows the approved reference, amount and check time.

## Evidence required

Palpluss documents that wallet principal is credited back on B2C failure, and that the transaction then shows as `REVERSED`. The monitor requires all of the following before it closes an attempt. [Palpluss payout lifecycle](https://docs.palpluss.com/guides/transaction-lifecycle) · [Palpluss B2C payout reference](https://docs.palpluss.com/api-reference/b2c/payout)

1. The provider transaction is an exact live B2C match for the merchant, authorized reference, KES amount and verified destination. Palpluss reports `REVERSED` and explicitly includes a null M-Pesa receipt.
2. Complete bounded wallet searches find exactly one linked principal withdrawal and one linked principal return credit for the full authorized amount. The credit follows the debit. The approval predates the transaction. Service fees are outside the principal match. [Palpluss wallet history](https://docs.palpluss.com/api-reference/account/wallet-history)
3. The database still owns the check claim and can match the original approval, recipient, statement and funding account. A prior settlement, mixed evidence, previously used transaction or previously used wallet entry blocks closure.

The failure status alone cannot establish that funds returned. Stripe likewise exposes a separate balance transaction for the return of failed or cancelled payout funds. [Stripe payout object](https://docs.stripe.com/api/payouts/object)

The old reference is retired after closure. A contradictory late success under that reference goes to the existing refund evidence review. A verified pre-delivery return does not create a refund receipt or move the deposit ledger. The next authorization uses the current funding and destination checks. The monitor only reads Palpluss.

## Deploy and verify

Apply `20261210010100` and `20261210010200` after the refund tracking migration. Use the same merchant-specific read-only keys and guarded scheduler from [automatic deposit refund tracking](LEASE_DEPOSIT_REFUND_MONITORING.md). The cron response includes a `returned` count and separates failed checks from the last stored observation.

In an isolated environment, verify the exact returned match and its replay, missing and mismatched wallet legs, an omitted receipt, an expired claim, a previously delivered refund, a changed recipient, a late success on the retired reference, and a fresh authorization with a distinct reference. Confirm that the held balance and receipt records agree with each outcome. Check the tenant page, the landlord page and the admin review inbox for the same statement.

Before enabling a merchant, confirm that their authenticated transaction detail includes an explicit null receipt on a pre-delivery return and that the wallet credit is identified as `B2C_REVERSAL` or `B2C_WITHDRAWAL_REVERSAL`. The public transaction detail example omits the receipt field. Missing fields and unrecognized credit types keep the attempt under review. [Palpluss transaction details](https://docs.palpluss.com/api-reference/transactions/get) · [Palpluss wallet history](https://docs.palpluss.com/api-reference/account/wallet-history)

To pause scheduled checks, disable the monitoring workflow variable. If the application rolls back to Phase 14, preserve the applied migrations and returned-attempt history so a retired reference stays retired.
