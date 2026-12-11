# Automated rent billing

## Phase 1

Landlords enable automatic monthly rent bills in **Rent overview**. They can start this month or next month. Next month is the default, which gives a portfolio using other payment channels a clear cutover. Starting this month uses the confirmed rent payments already recorded for that month. The start date is saved once. Earlier payments remain on the statement and the job does not create bills for earlier months.

- Bills are issued for eligible active leases in Nairobi calendar time. Each bill stores the lease, the billing month, the rent amount, its currency, the due date, and when the grace period ends. Issued amounts remain tied to their original billing month when lease terms change.
- A verified Palpluss payment remains a receipt in the existing payment ledger. A bill shows confirmed rent amounts allocated to its own lease and month. An overpayment stays visible as credit. Other leases and currencies keep independent balances.
- **My home** lists issued bills, including older unpaid bills. The payment confirmation shows the chosen month and the current amount. Each prompt still starts with payer confirmation and Palpluss verifies the result before the receipt posts.
- Once automated billing begins, the legacy tenant rent-reminder and landlord arrears emails stop for that portfolio. That email job derives amounts from mutable lease terms. Issued bills stay available in the portal and drive the current [rent updates](#phase-3-rent-updates). Lease-expiry notices continue through the existing schedule.

## Production verification

1. Apply the billing migrations before releasing the app. The scheduling migration registers `mitasafi-rent-billing` when `pg_cron` is available. Check the job in Supabase Cron and confirm a successful run in `cron.job_run_details`. Without `pg_cron`, configure the protected recovery job as the scheduler.
2. Configure the GitHub Actions secrets `SITE_URL` and `CRON_SECRET` for the recovery job. The workflow calls `POST /api/cron/rent-billing` hourly by default. Set the repository variable `RENT_BILLING_RECOVERY_ENABLED=false` to pause the job. Its response reports only the numbers scanned and issued. Monitor job failures and recurring full batches.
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

### Phase 3 rent updates

**My home → Rent updates** shows reminders and verified payment receipts. In-app delivery is the default. Tenants can choose one enabled external channel with a verified contact on their account. They can return to in-app delivery at any time. A contact change requires a fresh opt-in. External notices direct the renter to sign in for balances and receipts.

- The scheduler uses the Nairobi calendar and issued bills. It honours the landlord’s due-soon window, due-date setting, and overdue setting. Each reminder is limited to one per milestone. It pauses for a bill with a pending or disputed payment and skips fully covered balances. External rent reminders run from 08:00 to 20:00 EAT. Payment confirmations are eligible on every scheduled run, at any hour. Receipts verified before rollout do not trigger a backfill of messages. [DoorLoop rent notifications](https://support.doorloop.com/en/articles/6075986-set-up-rent-payment-notifications)
- The worker checks the current balance after credits, the tenant’s verified contact and the current consent again before reserving a send. Resend retries reuse one idempotency key and stay inside the provider’s 24-hour window. If SMS or WhatsApp has an uncertain result, the system holds the outcome as unconfirmed. No other channel takes over automatically. [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys)
- **Rent overview → Notice delivery** shows the last 30 days. Provider acceptance, confirmed delivery, failed delivery, unknown results and skipped sends are separate. The report does not include addresses, phone numbers or provider references.

#### Enable and verify delivery

1. Apply migrations `20261208103400` through `20261208103600`. In an isolated deployment, verify recurring bill scheduling and run `POST /api/cron/rent-notices` with the existing bearer `CRON_SECRET`. Confirm it creates in-app updates with all external channels off. The GitHub workflow uses `SITE_URL` and `CRON_SECRET` and runs every 15 minutes by default. Set the repository variable `RENT_NOTICES_ENABLED=false` to pause the job. The provider settings and verified tenant opt-in below control external delivery.
2. Start with a test renter and email. Verify the notification sender domain in Resend. Configure `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, and `RENT_NOTICES_EMAIL_ENABLED=true`. Register `POST /api/notifications/rent/resend` for `email.sent`, `email.delivered`, `email.failed`, `email.bounced`, `email.suppressed`, and `email.complained`. Test a repeated callback and a permanent bounce. A hard bounce or complaint returns the current consent to in-app delivery. [Resend delivery events](https://resend.com/docs/webhooks/event-types)
3. For SMS, configure the approved transactional Kenya sender ID with Africa’s Talking, set `SMS_ENABLED=true` and `RENT_NOTICES_SMS_ENABLED=true`, and use a production account. Verify the provider confirms acceptance for the opted-in test number and that a blacklisted recipient returns to in-app delivery. Handset delivery stays unconfirmed. [Africa’s Talking Kenya SMS](https://help.africastalking.com/en/articles/12381163-bulk-sms-kenya)
4. For WhatsApp, verify the business phone and register `/api/notifications/rent/whatsapp` for message statuses and inbound messages. Configure the signed callback, exact approved utility template names and locale, and the current Graph API version using the settings in `.env.example`. Templates use a static link to the signed-in rent portal. Use `RENT_NOTICES_WHATSAPP_ENABLED=true` only after confirming template approval. Test an upcoming bill and receipt. Reply **STOP** and check delivery switches to in-app. Case-insensitive **ACHA** and **SITISHA** also work. Overdue rent collections stay out of WhatsApp. [WhatsApp business messaging policy](https://whatsappbusiness.com/policy/)
5. Exercise channel switching, a changed verified address, a paid or credited bill waiting in the queue, a pending payment, quiet hours, and two concurrent worker calls. Confirm ahead-of-time reminders stop when the balance is covered. Replayed signed callbacks should leave the same delivery state.

### Phase 4 rent settlement

**Rent payments → Settlements** shows confirmed tenant rent, matching bank and Paybill postings, and entries that need attention. An approved statement feed submits postings automatically. The system preserves a monthly snapshot of eligible collections after the bank evidence matches. See the [feed contract, rollout and reporting rules](RENT_SETTLEMENTS.md).

### Phase 5 rent payment plans

**Rent overview → Payment plans** lets a landlord propose two to six installments on an issued KES bill. **My home → Payment plans** lets the linked tenant review the exact amounts and dates, then accept or decline. On acceptance, the tenant can pay the next installment through the existing M-Pesa checkout. See the [workflow and staging checks](RENT_PAYMENT_PLANS.md).

### Phase 6 eTIMS rent tax invoices

**Rent overview → Tax invoices** tracks original rent bills submitted through a KRA-certified connector for reviewed leases. Tenants can open confirmed tax invoices from the **Statement** tab in **My home**. The existing rent bills, receipts and payment plans continue to account for what was billed and paid. See the [eTIMS connector contract, activation and recovery guide](RENT_ETIMS.md).

### Phase 7 eTIMS credit notes

Open **Credit notes** from an issued rent tax invoice to request a correction. The approved connector uses the original issuer and invoice and returns its own official credit note document. Authorized tenants can download confirmed notes alongside the original tax invoice. See the [credit-note rollout and recovery guide](RENT_ETIMS_CREDIT_NOTES.md).

### Phase 8 rental income preparation

**Reports → Rental income** shows confirmed KES rent by the Nairobi month it was received. Select a property to review the records, save the exact closed-month worksheet, or download it for filing preparation. See the [eRITS worksheet guide](RENT_ERITS.md).

### Phase 9 utility invoices and monthly billing

**Rent overview → Utility invoices** lets a landlord bill the linked renter for water, electricity, waste collection or internet. **My home → Utility bills** gives tenants a separate bill, M-Pesa checkout and receipt. Fixed charges can issue automatically each month. See [utility billing, collection and rollout](RENT_UTILITIES.md).

### Phase 10 security deposit collection

**Rent overview → Security deposits** shows deposits due and deposits recorded as held by currency. The linked tenant opens **My home → Security deposit** to pay a pending KES deposit or view verified payment evidence. See [deposit collection, historical records and rollout](RENT_DEPOSITS.md).

### Phase 11 move-out statements

**Security deposits → Move-out statements** gives landlords and tenants an itemized review of the held deposit, deductions and proposed refund. The tenant can accept the latest version or request changes. Both parties can open or save the statement and earlier versions. See [move-out review, notifications and rollout](LEASE_MOVE_OUT.md).

### Phase 12 deposit refund setup

After agreement, **Refund setup** shows whether the payout account is verified and whether the tenant has confirmed a destination. The landlord can save or cancel approval of the exact agreed refund. See [funding account review and refund authorization](LEASE_DEPOSIT_REFUNDS.md).

### Phase 13 deposit refund reconciliation

MitaSafi can reconcile an existing Palpluss payout against its wallet debit and the saved refund authorization. Both parties can see the verified outcome and save a private receipt. Flagged evidence goes to the admin review inbox. See [the connector contract and rollout checks](LEASE_DEPOSIT_REFUND_RECONCILIATION.md).

### Phase 14 automatic refund tracking

The scheduled monitor finds already-started Palpluss payouts by the saved authorization reference. It shows pending payouts separately from verified payments and checks recently confirmed transfers for reversals. See [account configuration, statuses and rollout checks](LEASE_DEPOSIT_REFUND_MONITORING.md).

### Phase 15 verified returns before delivery

When Palpluss shows that a refund was returned to the landlord's B2C wallet before delivery, the monitor can retire the old reference after matching both wallet entries. The refund stays due and a fresh attempt needs explicit landlord approval. See [evidence, user states and rollout checks](LEASE_DEPOSIT_REFUND_RETURNS.md).

### Phase 16 alerts for verified refund returns

The landlord and renter receive an in-app alert when a verified return closes a refund attempt. Each alert opens the recipient's private refund page. A renter sees that the refund is still due, and a landlord can review the next step there. See [refund return alerts and rollout](LEASE_DEPOSIT_REFUND_RETURN_NOTICES.md).

### Payout requests, deductions and refund exceptions

- An enabled landlord can request the exact authorized payout from the refund page. Palpluss approval and verified settlement each have their own status. See [payout dispatch and rollout](LEASE_DEPOSIT_REFUND_DISPATCH.md).
- The landlord can record agreed deductions from the move-out statement. Both parties can see the posting, with cash refunds and held balances tracked separately. See [deposit deduction accounting](LEASE_DEPOSIT_DEDUCTIONS.md).
- Admins can record follow-up and close a review case against the evidence seen at that time. New conflicting evidence reopens the case. See [refund exception handling](LEASE_DEPOSIT_REFUND_CASES.md).
