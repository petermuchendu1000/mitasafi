# Automated rent billing

## Phase 1

Landlords enable automatic monthly rent bills in **Rent overview**. They can start this month or next month. Next month is the default, which gives a portfolio using other payment channels a clear cutover. Starting this month uses the confirmed rent payments already recorded for that month. The start date is saved once. Earlier payments remain on the statement and the job does not create bills for earlier months.

- Bills are issued for eligible active leases in Nairobi calendar time. Each bill stores the lease, the billing month, the rent amount, its currency, the due date, and when the grace period ends. Issued amounts remain tied to their original billing month when lease terms change.
- A verified Palpluss payment remains a receipt in the existing payment ledger. A bill shows confirmed rent amounts allocated to its own lease and month. An overpayment stays visible as credit. Other leases and currencies keep independent balances.
- **My home** lists issued bills, including older unpaid bills. The payment confirmation shows the chosen month and the current amount. Each prompt still starts with payer confirmation and Palpluss verifies the result before the receipt posts.
- Once automated billing begins, the legacy tenant rent-reminder and landlord arrears emails stop for that portfolio. That email job derives amounts from mutable lease terms. An issued bill is available in the portal. Invoice-based reminders and receipts by email, SMS, and WhatsApp are a later phase. Lease-expiry notices continue through the existing schedule.

## Production verification

1. Apply the billing migrations before releasing the app. The scheduling migration registers `mitasafi-rent-billing` when `pg_cron` is available. Check the job in Supabase Cron and confirm a successful run in `cron.job_run_details`. Without `pg_cron`, configure the protected recovery job as the scheduler.
2. Configure the repository variable `RENT_BILLING_RECOVERY_ENABLED=true` once the endpoint and its existing `SITE_URL` and `CRON_SECRET` secrets are available. The recovery job calls `POST /api/cron/rent-billing`. Its response reports only the numbers scanned and issued. Monitor job failures and recurring full batches.
3. Use an isolated staging deployment to exercise a new lease, an existing lease with a part payment, a renewal, move-out, and month rollover. Confirm the same amount in the bill, checkout, and both statement views. Also check an owner and tenant from a second portfolio.
4. Review cutover with a pilot landlord whose payment records are current. Confirm the collection destination and test a tenant-authorized checkout through the [Palpluss rollout steps](PALPLUSS_COLLECTIONS.md). Enable the portfolio from its Rent overview.

## Phase 2 payment verification

- **Pay in full** is the default. Where the landlord allows it, tenants can choose **Pay part now** on an issued KES bill. Each M-Pesa request must be at least KES 1. A partial payment also leaves a balance of at least KES 1 so it can be collected online. The server rechecks the selected bill, outstanding balance and landlord setting before reserving the payment.
- A confirmed payment updates exactly the lease and billing month it was reserved for. A repeat callback or recovery check reuses the same payment evidence. Credits remain visible against the bill where the overpayment occurred.
- Both sides can open and save an M-Pesa receipt after verification. The receipt displays the amount actually paid, the date of payment in Nairobi, the billing month and the M-Pesa code. The receipt URL requires a signed-in account entitled to see that payment.
- **Rent payments** distinguishes routine incomplete payments from cases that need attention. Incomplete evidence or a provider discrepancy keeps the original record available for investigation. Palpluss documents `REVERSED` as a B2C wallet outcome. A reported STK reversal goes to review and does not automatically reduce an already confirmed rent payment. [Palpluss transaction lifecycle](https://docs.palpluss.com/guides/transaction-lifecycle)
- In staging, enable and disable partial payments. Try a changed balance, a second prompt while one is unresolved, a delayed callback, a receipt retry and a receipt URL from a different account. Verify both statements and check that the paid amount is distinct from the balance still due.

Utility invoices, fees and payment plans require their own rules. Carrying a credit across rent bills, executing refunds, sending reminders and receipts over email, SMS or WhatsApp, and adding new settlement feeds remain separate work.
