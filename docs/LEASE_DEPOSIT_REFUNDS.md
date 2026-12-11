# Deposit refund setup

An agreed move-out statement provides the exact refund amount. The payout account, recipient, and landlord authorization each have their own record. **Refund authorized** means approval was saved. The refund remains due until [payout reconciliation](LEASE_DEPOSIT_REFUND_RECONCILIATION.md) verifies the transfer.

## Verify the funding account

An authorized admin can open **Payouts → Deposit refund funding**, look up the landlord’s account ID, and record an approved Palpluss merchant UUID and a private case or evidence reference. The evidence should establish the landlord’s control of the merchant account, the approval to use it for these refunds, and B2C eligibility. The case reference identifies evidence stored in the agreed operations system. Keep Palpluss credentials in that system’s managed secret storage. [Palpluss go-live requirements](https://docs.palpluss.com/guides/going-live) · [Owner-held deposit workflows](https://support.doorloop.com/en/articles/6399549-record-an-owner-held-security-deposit)

Only one active account can be bound to a landlord. A merchant identifier previously verified for one landlord remains tied to that landlord. Suspending an account puts its affected open authorizations into review. Restoring an account creates a new verification version, which requires a new authorization before use. The registry records authorization evidence. It does not check a live wallet balance.

## Confirm the destination and amount

1. The linked tenant opens **Refund setup** from their agreed statement. They can explicitly confirm their verified Kenyan account phone as the M-Pesa destination. The screen shows only a mask. The number used for the incoming deposit prompt is not reused. Renters without an existing verified account phone can open support from the page.
2. The landlord opens the same refund from their move-out dashboard. If the existing agreement, recipient confirmation and funding account still match, the landlord can review the amount and save an authorization. In-app notices link to the scoped refund setup and carry no phone details or amounts.
3. A changed lease, payment evidence, recipient phone, or funding account blocks reuse of the saved authorization. The landlord can cancel and review the updated setup. The original agreement remains available. A retry with an earlier approval cannot recreate a cancelled authorization.

Online preparation accepts KES refunds of KES 10 or more, the provider’s documented B2C minimum. Other amounts and currencies retain their agreed statements. No rent balance, deposit ledger entry, wallet balance, M-Pesa transfer or confirmation receipt is changed by preparation. [Palpluss B2C API](https://docs.palpluss.com/api-reference/b2c/payout)

## Agreed refunds below KES 10

When an agreed KES refund is positive and below the online payout minimum, both refund pages show the exact amount and a move-out statement reference. **Get help with this refund** opens a small deposit refund request. The landlord handles the refund, and either party can contact support to follow up.

1. The requester includes the statement reference and agreed amount in the support message. The existing private support queue stores the request and returns a separate contact reference.
2. Support confirms the requester’s association with the lease and checks the agreed statement, current held balance, and any refund evidence before discussing settlement options. Use the current ledger when a statement and the held balance differ.
3. Keep the exact recorded balance pending until verified settlement evidence can be booked. The support request tracks assistance only. The current ledger workflow records confirmed PalPluss refunds of KES 10 or more, so an approved channel and evidence workflow for a subminimum balance is a separate prerequisite for closure.

Use the deposit ledger for the liability. Rounding the amount, converting it into a rent credit, or recording an unrelated rent payment cannot settle the agreed deposit refund. [PalPluss payout minimum](https://docs.palpluss.com/api-reference/b2c/payout)

## Before adding payment dispatch

Confirm with Palpluss how an integration selects the verified landlord’s B2C wallet and how to verify the account and its available payout balance. A shared platform key, an incoming collection destination and a service-fee wallet cannot establish those facts. Plan for provider approval, an idempotent transfer reference, authenticated status recovery, matching amount and destination, and evidence of success or reversal. Keep simulated runs network-isolated from the provider. [Palpluss B2C API](https://docs.palpluss.com/api-reference/b2c/payout) · [Provider approvals](https://docs.palpluss.com/guides/mcp-keys) · [Provider terms](https://www.palpluss.com/terms)

## Rollout checks

Apply `20261208105600` through `20261208105800`. In an isolated deployment, use an agreed statement and synthetic identities to exercise unauthorized scope, tenant confirmation, repeated approval, account suspension and restoration, a changed verified phone, cancellation, and cases with no eligible online refund. Check that both authorized parties see consistent readiness, that no approval changes the held balance, and that notification retries create one entry per transition.
