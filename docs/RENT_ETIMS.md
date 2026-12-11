# eTIMS rent tax invoices

Landlords see tax invoice status in **Rent overview → Tax invoices**. A tenant with an invoice record can open **My home → Statement → Tax invoices**. Once the connector confirms issuance, both can download the certified connector’s original document while they have access to that bill. KRA provides an invoice number checker and QR verification. [KRA invoice verification](https://www.kra.go.ke/component/kra_faq/faq/663)

## What each record means

| Record       | Source                    | What it shows                                                                       |
| ------------ | ------------------------- | ----------------------------------------------------------------------------------- |
| Rent bill    | MitaSafi                  | The charge for the rent month and when the bill was issued                          |
| Rent receipt | Verified Palpluss payment | The amount actually paid and the payment date                                       |
| Tax invoice  | Approved eTIMS connector  | The control unit invoice number and the date of issuance confirmed by the connector |

Each approved bill can produce one invoice submission for its original KES amount. Partial payments, payment plans, credits applied to a balance and bank postings do not create a new tax invoice. The connector owns the approved tax treatment, valid issue timing, supplier details, buyer details where applicable, and the fiscal artifact. Before enabling a lease, verify that the issued-bill event is an approved time to submit and that the rent bill amount is the gross amount to invoice. eRITS separately supports rental property registration, filing and payment of Monthly Rental Income tax. [KRA eTIMS integration](https://www.kra.go.ke/business/etims-electronic-tax-invoice-management-system/learn-about-etims/etims-system-to-system-integration) · [KRA eRITS notice](https://www.kra.go.ke/news-center/public-notices/2306-on-boarding-of-rental-properties-on-erits-2)

## Activate a certified connector

1. Apply migration `20261208104400` before releasing the app. Confirm which KRA-certified integration and taxpayer identity will issue documents for each lease. KRA offers OSCU for online integrations and VSCU for scenarios such as bulk or intermittent connectivity. Use a certified partner or complete KRA’s self-integration and testing process. For a letting agency, verify which taxpayer is the authorized issuer. Review the rent category, item treatment, buyer identification, issuing location and timing with the responsible taxpayer and connector. [KRA taxpayer portal](https://etims.kra.go.ke/main/signup/indexLearnMore) · [KRA taxpayer guidelines](https://www.kra.go.ke/images/publications/eTIMS-Taxpayer-Guidelines_2024.pdf)
2. Configure the certified integration or an internal bridge to it using the contract below. The opaque `account_key` identifies the approved issuer route. The opaque `item_key` identifies the reviewed lease-specific service, tax treatment and buyer route as needed. Verify that the connector can honor both together. Keep KRA credentials, device material, and buyer and seller PINs in the appropriate connector and taxpayer systems. MitaSafi sends only the immutable bill reference and the approved mapping keys.
3. From a restricted database operator session, insert `rent_etims_enrollments` with `lease_id`, `landlord_id`, `tenant_id`, linked account as `renter_id`, `account_key`, `item_key`, `active_from`, `verified_at` and `enabled`. Confirm this is an active linked KES lease, and document the connector approval before enabling it. Use `active_from` for the first approved Nairobi calendar day. The database records when the configured scope was enabled. Historical bills already issued before activation stay outside automatic submission. Disable the previous enrollment before changing its reviewed scope.
4. Set host secrets `RENT_ETIMS_CONNECTOR_URL` and `RENT_ETIMS_CONNECTOR_TOKEN`. The URL is a fixed HTTPS DNS host with an optional base path. Use separate sandbox credentials, routes and data for staging. The worker fails before claiming work if these settings are unavailable.
5. Verify a pilot using the checks below. Set `RENT_ETIMS_ENABLED=true` in the app environment to permit the worker to run, and set the GitHub repository variable of the same name to start the schedule. An existing deployment with only the GitHub variable receives `worker_disabled` until the app flag is set. The schedule uses the existing `SITE_URL` and `CRON_SECRET` secrets to call `POST /api/cron/rent-etims` every 15 minutes. Each scheduled run handles up to 20 submissions and lookups combined. Check peak invoice volume and queue delay against the connector’s approved timing before expanding the pilot. Keep both controls off until the connector and approved lease are ready.

## Bridge contract

Calls carry `Authorization: Bearer <configured token>`, use HTTPS, and reject redirects. All values below are synthetic. The bridge must persist the idempotency ID independently and use it to recover the same invoice even if its initial response was lost. An external job may never create a second fiscal invoice for the same ID or authorized source bill.

- `POST /rent-invoices` reserves and submits the invoice for the exact snapshot. The `Idempotency-Key` header equals `id`.
- `GET /rent-invoices/{id}` looks up the same job. The lookup has no issuance side effects.
- `GET /rent-invoices/{id}/document` serves only the final original PDF. Return `Content-Type: application/pdf` and `X-Rent-ETIMS-Invoice-Number` equal to the confirmed control unit invoice number. The route passes the document through as a private download. The app accepts PDFs up to 5 MiB and ignores upstream filenames.

```json
{
  "version": 1,
  "id": "b5d03e54-2b96-48bd-98ed-a2ba9c535253",
  "account_key": "approved-supplier-sandbox",
  "item_key": "approved-rent-route-sandbox",
  "bill_id": "36efb619-f83d-4e95-88d1-0fc04f874033",
  "period": "2026-12",
  "amount": 14000.25,
  "currency": "KES",
  "bill_issued_on": "2026-12-08"
}
```

For JSON results, echo all request fields exactly, including the original bill day and amount. Add `status` of `pending`, `rejected` or `issued`. An `issued` result includes the verifiable control unit `invoice_number` and confirmed local `issued_on` date. The `verification_code` is optional and accepts an opaque identifier. Keep any QR image and its verification target in the certified document. Present `issued` only after accepted confirmation. The application bounds the JSON response to 16 KiB and rejects mismatched evidence, invalid dates and reused invoice numbers. [KRA iTax invoice checker guide](https://www.kra.go.ke/images/publications/Updated-ETI-presentation-May-2022.pdf#page=13)

## Retry and recovery

- **Queued** means an approved bill is waiting for the worker. **Awaiting confirmation** means the submission slot is recorded and the worker may check the official outcome. **Issued** requires valid connector evidence. **Needs review** includes a changed enrollment, rejected or conflicting evidence, or a lookup that reached its retry limit.
- The database commits the one allowed submission slot before the first POST. A timeout, 404 or temporary error leads to read-only lookups with backoff. An unavailable first response may still mean the connector issued a document. Retain the same ID and use the connector’s durable registry to resolve the result. A changed lease link or disabled scope blocks new submission reservations. A request with a reserved slot may already be in flight, and its outcome can still be checked.
- To recover a dispatched invoice in **Needs review**, an authorized database operator can call `recheck_rent_etims_invoice(id)`. This reopens the same ID for lookups and preserves the original submission time. Find the existing record with the connector. If operations determine an invoice was never generated and the connector needs to complete it, use that same authorized job record and audit trail. A connector document that is temporarily unavailable can be downloaded once the connector restores it.
- For a fiscal correction, open [Credit notes](RENT_ETIMS_CREDIT_NOTES.md) on the original issued tax invoice. Route payment reversals through Rent payments. A reversal alone does not instruct the app to issue a credit note. [KRA invoice and credit note guidance](https://www.kra.go.ke/business/etims-electronic-tax-invoice-management-system/learn-about-etims/types-of-etims-solutions)

## Staging verification

Apply `20261212011100` and use the [pilot readiness check](LANDLORD_AUTOMATION_PILOT.md#check-the-staging-configuration) for the one named lease. Its report distinguishes the app worker flag, syntactically valid connector configuration, and the current database enrollment. It does not contact the connector or prove that a bill is queued, a taxpayer is certified, or the issuing solution will accept the invoice.

1. Test one approved lease, one unapproved lease, one previously issued bill, and another agency’s account. Create a fresh KES bill and run the worker. Confirm one job uses the approved provider keys and original bill amount. Check dates and the authorized issue context against the connector’s sandbox records.
2. Simulate a pending confirmation, timeout after submission, duplicate worker claim and replayed result. Confirm all recovery uses lookup, with one stored invoice identity. Try a changed amount and a reused control unit invoice number. The conflicting job should stay in review.
3. Sign in as the original tenant, the landlord, and an unrelated user. Download the exact original PDF through the app and verify its issuer identity and amount in the sandbox tools. A relinked tenant cannot open an older occupant’s invoice. If the PDF is temporarily unavailable, the confirmed record remains visible.
4. Approve and settle two installments, apply a credit, and import bank posting evidence. Confirm the original invoice job count and amount stay intact. Disable the enrollment and confirm a newly issued bill stays out of the queue.
