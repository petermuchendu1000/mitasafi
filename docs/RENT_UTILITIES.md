# Utility billing

Landlords can open **Rent overview → Utility invoices** for the portfolio, or open **Utility bills** on a lease to work with that renter. Tenants open **My home → Utility bills** to see amounts, due dates, meter readings, payment status and receipts. Bills and payment evidence stay in the utility ledger. Rent balances, rent credits, eTIMS and rental-income worksheets use their existing records.

## Issue a bill

- Select a lease with a linked renter and a KES unit. The billing month must overlap the lease. Use the agreed fixed charge, or enter previous and current meter readings and the applicable price per m³ for water or kWh for electricity. Meter readings allow up to three decimal places. Prices allow two. The server calculates the difference and rounds the bill to two decimal places. There is no default tariff. [WASREB tariff guideline](https://wasreb.go.ke/wp-content/uploads/2024/07/Tariff-guideline.pdf#page=20)
- Enter a due date and review the amount before issuing. Issue retries with the same terms resolve to the original bill. One live bill can exist per lease, utility and billing month. An unpaid bill can be cancelled when there is no unresolved collection or receipt. A corrected bill can then be issued with the right terms, while the cancelled bill stays in history.
- Bill amounts range from KES 1 to KES 10,000,000 in MitaSafi. M-Pesa and Palpluss still apply their own transaction limits. The renter pays the full amount for one utility invoice in a single prompt.

## Set up monthly billing

- In **Monthly billing**, choose an active lease, utility, amount and due day from 1 to 28. A schedule starts the next calendar month in Nairobi. Amount and due-day changes take effect the next month. Saving the same terms again retains the original start date. Use a one-off invoice for any bill that needs to be issued this month.
- The scheduled worker issues bills for the current month. It uses the lease and renter approved when the schedule was saved. It skips charges if the occupancy changes or a bill already exists for that month, including a cancelled bill. Stopping a schedule stops future issue runs and preserves existing invoices. Monthly schedules use fixed amounts. Record actual readings each month to issue metered bills. [DoorLoop recurring charges](https://support.doorloop.com/en/articles/18178088-recurring-rent-charges-credits-reports)

## Collect and verify payments

- The linked renter requests the M-Pesa prompt and approves it on their phone. MitaSafi reserves one attempt before calling Palpluss and checks the invoice amount again. A timeout or lost response sends checkout to status checking. The scheduler and signed callbacks recover the reserved reference without requesting a second prompt. [Palpluss STK reference](https://docs.palpluss.com/api-reference/stk/initiate)
- If Palpluss has no bound transaction after 15 minutes, the attempt appears as needing review. A renter can check its status or reach support from the bill. The original attempt remains reserved while recovery runs. Check the invoice and original reference in provider records before resolving a reported charge. A missing lookup result alone does not establish that money did not move.
- A receipt appears when provider evidence matches the reserved reference, account, amount and currency and includes the M-Pesa receipt code. The receipt is available to the authorized renter and landlord. A later conflicting provider result marks the payment for review and keeps its original receipt. The workflow issues no automatic refunds.
- Utility invoice issue events are visible in the signed-in dashboard. The rent SMS, WhatsApp and email reminder schedules keep their existing rent-only scope.

## Rollout checks

Apply migrations `20261208104800` through `20261208105000` before releasing the app. Confirm that the existing Palpluss collection configuration and verified landlord M-Pesa destination are ready. In staging, issue a fixed bill and a metered bill, verify the payer and owner scopes, and test an approved payment, an expired prompt, repeated signed evidence and the receipt. Test a changed renter and a stopped schedule.

To run monthly billing, configure the existing Actions secrets `SITE_URL` and `CRON_SECRET` and set repository variable `UTILITY_BILLING_ENABLED=true`. The job calls `POST /api/cron/utility-billing` and reports batch counts. Test the protected endpoint with a staging schedule before enabling it on the live site. Each request processes up to 50 schedules. The workflow drains up to five batches per run and picks up any remaining schedules next time.

Turn `UTILITY_BILLING_ENABLED` off to pause scheduled issuance during an incident. Existing invoices, receipts and their recovery records remain available for reconciliation.
