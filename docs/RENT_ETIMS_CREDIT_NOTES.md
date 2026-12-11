# eTIMS rent tax credit notes

Landlords go to **Rent overview → Tax invoices** and open **Credit notes** on the issued invoice. They choose a partial correction or a full correction of the remaining tax invoice amount, give a reason and review the exact amount before confirming. They can cancel while the request is queued. Authorized tenants can open **My home → Statement → Tax invoices → View credit notes** to see issued notes and download the original documents. The rent balance and any M-Pesa refund follow their own workflows.

## What the connector must support

- KRA guidance requires a credit note to reference the original invoice and be generated through the solution that issued it. The approved connector must preserve the original taxpayer, control unit route, classification and item, and verify the reduction and any proportional tax adjustment. The original invoice stays available. [KRA invoice and credit note guidance](https://www.kra.go.ke/business/etims-electronic-tax-invoice-management-system/learn-about-etims/types-of-etims-solutions) · [KRA original invoice reference](https://www.kra.go.ke/component/kra_faq/faq/433)
- This workflow allows one partial credit note and a possible full credit of the remaining amount. The total of issued notes and the amount reserved for an unresolved correction cannot exceed the original invoice. The bridge must apply its own authoritative limits, including corrections already recorded outside MitaSafi. Check the sequence and remaining amount with the issuer before enabling each lease. [KRA eCitizen VAT guide](https://www.kra.go.ke/images/publications/How-to-Access-eTIMS-on-eCitizen---VAT.pdf#page=27)
- The app offers the standard six-calendar-month window from the original tax invoice’s issue date. The certified connector must validate the actual issuance date and applicable tax rules. Handle other timing paths with the issuer, including the court-determined commercial price dispute route described in section 16 of the VAT Act. [Kenya VAT Act, section 16](https://kenyalaw.org/akn/ke/act/2013/35/eng%402026-07-01/source#page=15)

## Activate and operate

1. Apply migration `20261208104500`. Validate both originals and credit notes with the approved connector in a separate sandbox. Confirm the bridge handles partial and full corrections, the documented reasons, official identifiers, and PDF downloads. [Original invoice rollout](RENT_ETIMS.md#activate-a-certified-connector)
2. Set `credit_notes_enabled=true` on the exact approved `rent_etims_enrollments` row in a restricted operator session. Review that lease, taxpayer, item and issuing solution before enabling it. Issued notes and originals keep their original references. Turn off the setting to stop new requests and block queued submissions that have yet to reserve a slot. Jobs that previously reserved a submission can still be checked.
3. The worker uses the same `RENT_ETIMS_CONNECTOR_URL`, `RENT_ETIMS_CONNECTOR_TOKEN`, `SITE_URL` and cron secret as the invoice worker. Set `RENT_ETIMS_CREDIT_NOTES_ENABLED=true` in the app environment when the connector and scoped pilot are ready, then set the GitHub repository variable of the same name to schedule it. An enabled invoice worker does not enable this worker. An existing deployment with only the GitHub variable receives `worker_disabled` until the app flag is set. The protected worker runs every 15 minutes and processes up to 20 combined submissions and lookups per scheduled run. Monitor confirmations, review counts and the age of queued requests.

## Bridge endpoints

- `POST /rent-credit-notes` accepts the immutable job input and the UUID in `Idempotency-Key`. Persist that reference before initiating issuance and never create a second correction for that job. Submit only to the original issuing solution and validate all amounts against its ledger.
- `GET /rent-credit-notes/{id}` reads the exact previously reserved job. It has no issuance side effects. Return the canonical status with the fields below.
- `GET /rent-credit-notes/{id}/document` returns the original PDF. Send `Content-Type: application/pdf` and `X-Rent-ETIMS-Credit-Note-Number` with the exact accepted control unit credit note number. The app accepts up to 5 MiB and sends a private attachment to an entitled user.

The immutable request below uses synthetic data. `kind` is `partial` or `full`. `amount` is the requested positive KES reduction. For `full`, use the **remaining** correctable amount. `reason` is `agreed_reduction`, `supply_cancelled` or `billing_error`. Map it to the original issuing solution’s accepted reason and supply classification. Buyer and seller identifiers stay with the authorized issuer.

```json
{
  "version": 1,
  "id": "b5d03e54-2b96-48bd-98ed-a2ba9c535253",
  "account_key": "approved-supplier-sandbox",
  "item_key": "approved-rent-route-sandbox",
  "bill_id": "36efb619-f83d-4e95-88d1-0fc04f874033",
  "period": "2026-12",
  "amount": 1250.25,
  "currency": "KES",
  "original_invoice_number": "SANDBOX/INVOICE/1",
  "original_issued_on": "2026-12-08",
  "kind": "partial",
  "reason": "agreed_reduction"
}
```

JSON results echo every request field exactly and add `status` of `pending`, `rejected` or `issued`. An issued result includes `note_number`, `issued_on` and an optional opaque `verification_code`. The note’s control unit number must differ from the original and from any other accepted document. Both issue dates use Nairobi calendar days. API calls use the fixed authenticated HTTPS bridge without redirects. The app limits JSON replies to 16 KiB.

## Uncertain outcomes

The database reserves one submission before calling the bridge. A timeout or lost worker triggers read-only lookup for that reference. A dispatched request in review retains its correction slot, including when the bridge reports a rejection. A database operator can find the request ID on the original invoice’s correction record and call `recheck_rent_etims_credit_note(id)` after investigating with the connector. This resumes lookups for the original job without creating a replacement. If the connector confirms a valid note issued within the allowed window, the application can record that evidence after the window has closed. Keep the original connector mapping available for historical reads and downloads.

## Staging checks

The [read-only lease pilot check](LANDLORD_AUTOMATION_PILOT.md#check-the-staging-configuration) reports readiness for a new correction only when a locally issued original still matches the current approved enrollment, is inside the Nairobi issue window, and has unreserved value to correct. An unresolved request consumes its slot. The check neither asks the connector for approval nor issues a note.

1. Open two issued invoices, one with credit notes approved and one without. Exercise landlord, original renter and unrelated account views. Check that an unrelated landlord cannot request, cancel or download a note. An unsigned user is sent to sign in.
2. Queue and cancel a correction before dispatch. Retry the exact original request key, change its amount, and attempt a second concurrent correction. The database should retain one reservation. Approve a partial correction, then use the remaining exact amount for a full correction. Try a stale balance and another partial note. Confirm that the existing bill, rent payments and receipt totals stay as recorded.
3. Simulate the lost response, duplicate document number, mismatched original invoice, late lookup and expired submission window. Check that recovery uses GET and that unsupported results stay in review.
4. Verify authorized users can download the original credit note PDF from the connector. Confirm that a relinked or unrelated tenant cannot read it. Use the connector’s sandbox and KRA’s verification instructions before activating production. [KRA invoice verification](https://www.kra.go.ke/component/kra_faq/faq/663)
