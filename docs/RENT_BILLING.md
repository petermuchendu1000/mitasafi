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

### Credits and payment issues

- A newly verified payment on an issued rent bill can leave a credit when another confirmed payment covered some or all of the bill before settlement. The system places the verified excess on the next open issued bill in the same lease and currency. An unresolved payment on that bill delays the credit until the payment has a confirmed outcome. Historical overpayments appear on the statement without creating new spendable credit.
- Statements and Rent overview show cash separately from applied and available credits. Credit already applied to a bill remains in its history. A conflicting provider result or change of linked payer holds remaining credit for review. A new lease, including an unlinked renewal, does not inherit credit automatically.
- A payer can report a problem from the receipt. Landlords see open and closed cases in **Rent payments → Payment issues**. If a reversal is needed, the landlord requests it through Palpluss Console or support within the provider’s 48-hour window and records the case reference after submission. This holds any unused credit from that payment while the provider outcome is unknown. The case timeline records each step. A case closure by itself provides no evidence that funds were returned. [Palpluss reversal terms](https://www.palpluss.com/terms)
- Check a simulated overpayment followed by a new bill and a pending prompt. Confirm that retrying the event leaves the receipt intact and applies credit once. Open a case as its original payer, record the external case as the related landlord, then test that another account cannot view it.

### Phase 3 delivery requirements

- Schedule each reminder from the issued bill and recheck its balance after credits just before dispatch. Keep a distinct confirmation for each verified receipt. Use the renter’s verified channel and record their preference. Keep reminder jobs separate from the legacy lease-based email schedule. [DoorLoop rent notifications](https://support.doorloop.com/en/articles/6075986-set-up-rent-payment-notifications)
- Pilot email first. Resend keeps email idempotency keys for 24 hours. Track provider acceptance separately from delivery, and avoid sending an uncertain message again after that retry window. [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys) · [Resend delivery events](https://resend.com/docs/webhooks/event-types)
- SMS needs an approved Kenyan sender ID and delivery-report handling. WhatsApp delivery requires renter opt-in and approved utility templates. Keep arrears collection off WhatsApp under its messaging policy. Use one elected external channel per notice and use a fallback only when the first channel definitively failed. [Africa’s Talking sender setup](https://help.africastalking.com/en/articles/407085-how-do-i-set-up-my-sender-id-in-kenya-or-uganda) · [WhatsApp business messaging policy](https://whatsappbusiness.com/policy/)

Utility invoices, fees, payment plans, and additional settlement feeds remain separate work.
