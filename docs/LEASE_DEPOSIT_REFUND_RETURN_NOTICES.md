# Alerts for verified refund returns

When a Palpluss payout returns before delivery and MitaSafi verifies the full return, the landlord and renter each get an alert in their notification bell and inbox. The renter sees that their refund is still due. The landlord can open the refund page to review what is needed before approving another attempt. [Refund return verification](LEASE_DEPOSIT_REFUND_RETURNS.md)

Palpluss identifies a wallet credit after a failed payout as `REVERSED`. Adyen likewise tracks the returned payout and the credit to the funding balance. MitaSafi confirms its wallet evidence before sending an alert. [Palpluss transaction lifecycle](https://docs.palpluss.com/guides/transaction-lifecycle) · [Adyen transfer lifecycle](https://docs.adyen.com/platforms/transfer-transactions/)

## Delivery and access

- The alert is saved in the same database transaction that closes the verified return. Each eligible recipient gets one alert per return. A dismissed alert stays dismissed if the return is replayed.
- Each link opens the signed-in refund page for the recipient's role and shows the current refund status. The notification contains the update and a link. Amounts, wallet evidence and recipient details are handled on the private refund and review pages.
- In-app delivery uses the existing notification bell and inbox. The existing rent notice preferences apply to the rent notice events shown in **Rent updates**.
- Account erasure removes these alerts from the user's inbox. If it is in progress when a return is verified, the monitoring worker can retry the update.

## Rollout

Apply migrations `20261211010000` and `20261211010100` after verified refund returns. The first adds alerts for future events. The second recovers the latest eligible historical return when the same agreed refund still needs attention. A settled refund, a newer approval, changed parties or conflicting payment evidence prevents a historical alert.

In an isolated environment, replay a verified return and check that each eligible account gets one alert. Open each link as its intended recipient and confirm the private refund page shows the same statement. Mark an alert as read and dismiss it. Repeat migration replay after dismissal to verify that the old alert stays dismissed. Exercise a pending or unproven transfer to confirm it keeps its original monitoring status.
