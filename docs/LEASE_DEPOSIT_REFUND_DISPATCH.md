# Request deposit payouts in MitaSafi

For enabled landlords, the saved authorization shows **Request payout**. This queues a Palpluss request for the agreed KES amount and the confirmed M-Pesa destination. The landlord reviews the payout in Palpluss when it asks for approval. The existing monitor confirms delivery from the transaction and wallet evidence before it posts a payment and issues a receipt. [Palpluss B2C payout](https://docs.palpluss.com/api-reference/b2c/payout) · [Palpluss approvals](https://docs.palpluss.com/guides/mcp-keys)

## Provision one merchant at a time

Apply migration `20261212010000` after the previous refund migrations. Configure the existing [automatic refund monitor](LEASE_DEPOSIT_REFUND_MONITORING.md) for this same merchant with its separate read-only key. Provision a dedicated live Palpluss MCP key with exactly `channels:read`, `transactions:read`, and `payouts:write`. Enable Palpluss payout approval for that key and set appropriate payout limits. [Palpluss key details](https://docs.palpluss.com/api-reference/account/api-key)

Set `DEPOSIT_REFUND_DISPATCH_ACCOUNTS` on the server to a private JSON array of `merchantId`, `keyId`, `channelId`, and `apiKey` objects. The merchant must already be bound to the landlord in refund funding. Before dispatching, MitaSafi checks the live key ID, the required approval policy, and that Palpluss returns the expected merchant for the configured payment channel. The channel verifies account ownership. The payout uses the authenticated merchant's B2C wallet, with no optional channel override. Use this dedicated in-app workflow for enabled refund references. [Palpluss payment channel lookup](https://docs.palpluss.com/api-reference/channels/get)

After staging verification, enable `DEPOSIT_REFUND_DISPATCH_ENABLED=true` on the server and in GitHub Actions variables. The dispatch workflow uses the existing `SITE_URL` and `CRON_SECRET` secrets. Verify that the separate monitoring workflow is active for the same pilot merchant before offering the request button in production.

If the destination or funding changes while an approval is pending, the refund moves to review and the dashboard removes its approval link. Declining the outstanding request happens in the Palpluss console. MitaSafi continues to check its result.

## What to verify before activation

Run the [landlord automation preflight](LANDLORD_AUTOMATION_PILOT.md) for the named merchant and check both scheduler switches before enabling dispatch.

- Check a correctly bound merchant, a wrong channel owner, a disabled approval policy, an existing Palpluss transfer with the same refund reference, and an incomplete provider search. MitaSafi starts a new payout request only after its checks pass and the landlord has explicitly requested it.
- Confirm that a Palpluss approval appears for the exact amount and destination. Exercise a pending approval, an executed approval, a rejection, an expiry, and an accepted payout with an interrupted response. Reopening the saved form or rerunning the worker must preserve the original request.
- Confirm that accepted requests show progress and that verified payment evidence alone issues a receipt. An ambiguous send stays in review. After PalPluss confirms that a request was never sent, an admin can [close the old authorization](LEASE_DEPOSIT_REFUND_CASES.md). The landlord can then review a fresh authorization if the current payout checks allow it. [PalPluss approval lookup](https://docs.palpluss.com/api-reference/approvals/get)

The app and scheduled job expose progress and aggregate counts. The verified full phone number is read by the server worker only at dispatch time and is omitted from the queue, dashboard and job results.
