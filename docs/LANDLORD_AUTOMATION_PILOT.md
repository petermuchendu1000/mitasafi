# Landlord automation pilot

Use a separate staging app and database, a named refund merchant, and a named eTIMS lease. These checks cover MitaSafi deposit refunds, rent tax invoices and credit notes. Choose each workflow independently so an invoice pilot can start with credit-note issuance paused.

## Check the staging configuration

Apply the pilot preflight migrations `20261212011000` and `20261212011100` and run the matching app. Supply the staging app's existing `CRON_SECRET` through the operator environment. The command uses the app's authenticated preflight endpoint. It reads configuration and the selected database record. It never starts a payment, claims a job, or contacts PalPluss, the eTIMS bridge, or KRA.

```sh
node scripts/landlord-pilot-preflight.mjs --site https://staging.example.invalid --workflow deposit_refund --subject 244bb153-4c18-45de-8dac-9f582f17d2e8
node scripts/landlord-pilot-preflight.mjs --site https://staging.example.invalid --workflow rent_etims_invoice --subject 12b1e3c4-c8a1-49ea-80d3-d1a7b086cd6d
node scripts/landlord-pilot-preflight.mjs --site https://staging.example.invalid --workflow rent_etims_credit_note --subject 12b1e3c4-c8a1-49ea-80d3-d1a7b086cd6d
```

The example IDs are synthetic. The subject is the approved PalPluss merchant UUID for a deposit refund and the exact lease UUID for either eTIMS workflow. The command accepts a bare HTTPS origin, plus HTTP loopback for a local fixture. The report includes check codes and statuses. It omits the bearer, subject, account keys and error payloads.

| Exit | Meaning |
| --- | --- |
| 0 | The selected app configuration and database checks passed. |
| 1 | A check failed or the selected database record could not be verified. |
| 2 | Input, authentication, the endpoint or the report could not be accepted. |

For refunds, the check looks for a distinct dispatch and monitoring credential configured for the same merchant and an eligible approved funding source. For invoices, it checks whether the lease has a current enrollment and the connector configuration passes the same validation as the worker. For a new credit note, the lease also needs correction approval and an eligible issued original with remaining correction room. Each report lists scheduler settings, provider credentials and actual execution as unchecked.

## Confirm the scheduler and app switches

| Workflow | App host | GitHub Actions repository |
| --- | --- | --- |
| Refund dispatch | `DEPOSIT_REFUND_DISPATCH_ENABLED=true` with both credentials configured | `DEPOSIT_REFUND_DISPATCH_ENABLED=true` and `DEPOSIT_REFUND_MONITORING_ENABLED=true` |
| Refund monitoring | The dedicated merchant monitoring account configured | `DEPOSIT_REFUND_MONITORING_ENABLED=true` |
| Rent tax invoice | `RENT_ETIMS_ENABLED=true` and the approved bridge configured | `RENT_ETIMS_ENABLED=true` |
| Rent credit note | `RENT_ETIMS_CREDIT_NOTES_ENABLED=true` and the original issuer's approved bridge configured | `RENT_ETIMS_CREDIT_NOTES_ENABLED=true` |

The two eTIMS app flags apply to direct authenticated worker calls as well as scheduled calls. When upgrading an environment that already runs a scheduler, coordinate the matching app flag. A scheduled job with a disabled app worker reports the mismatch before claiming work. Disabling an app worker pauses new submissions and status lookups through that worker. Historical documents remain available through their existing authorized download routes.

The refund dispatch scheduler requires both repository flags, including for a manual GitHub run. Keep the separate monitoring job available to reconcile transfers already started. Before beginning a new dispatch the app checks the paired monitoring credential with PalPluss. The authenticated key metadata establishes its current mode and scopes. A failed check defers the new payout and appears in the aggregate `failedMonitorChecks` count. Existing approval reads can continue after a temporary monitoring-key check failure. [PalPluss key metadata and approval controls](https://docs.palpluss.com/guides/mcp-keys)

## Rehearse each workflow and capture evidence

Record the application commit and migration versions, scoped merchant or lease, configuration report, scheduler flags, expected amounts and result for each scenario. Keep provider credentials and tenant identifiers out of shared evidence.

- **Deposit refunds.** Rehearse authorization, provider approval, transfer matching and receipt publication with simulated responses and a scratch database. Include a lost response, a confirmed refusal or expired approval, an unresolved case, and a return. Verify that uncertainty keeps the original request held and that authorized parties see the same outcome. PalPluss has a separate test mode. The MitaSafi refund dispatch worker requires live-mode credentials, so a test-wallet rehearsal and a live merchant pilot establish different evidence. [Refund dispatch setup](LEASE_DEPOSIT_REFUND_DISPATCH.md) [Refund exception recovery](LEASE_DEPOSIT_REFUND_CASES.md) [PalPluss test mode](https://docs.palpluss.com/guides/test-mode)
- **Rent tax invoices.** Verify the named lease with the certified issuer and staging bridge. Trace one approved bill through reservation, a simulated lost acknowledgement, an exact status lookup, confirmation and an authorized original PDF download. Confirm the original bill amount and that unrelated users cannot read the document. The sandbox and certification steps are part of KRA's integration process. [eTIMS invoice setup](RENT_ETIMS.md) [KRA system integration](https://www.kra.go.ke/business/etims-electronic-tax-invoice-management-system/learn-about-etims/etims-system-to-system-integration)
- **Credit notes.** Use a permitted issued original in the same issuing solution. Check cancellation before submission, one exact correction and a lost response. Compare the original invoice reference, amount remaining, accepted note number and permitted PDF download. Check that rent balances and receipts remain consistent. [eTIMS credit-note setup](RENT_ETIMS_CREDIT_NOTES.md) [KRA eTIMS solutions](https://www.kra.go.ke/business/etims-electronic-tax-invoice-management-system/learn-about-etims/types-of-etims-solutions)

Record observed results for the named pilot before expanding scope. To pause processing, turn off the affected scheduler and the corresponding submission flag on the app host. Preserve queued work, durable provider reservations and existing payment or tax evidence so operators can reconcile them when processing resumes.
