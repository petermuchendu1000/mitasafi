# My Home delivery

The original tenant design describes the starting point for My Home. The current entry point is `/dashboard/rent`. An owner creates the tenancy and issues a claim code. A renter accepts the code with the verified email specified by the owner. My Home already provides lease selection, rent position and payment history, receipts, payment plans, utilities, deposits, move-out and repair requests. The source also includes repair visit and completion handoffs for owners, assigned staff and the renter. [Tenant identity and access](TENANT_02_IDENTITY_AND_ACCESS.md) · [Experience design](TENANT_03_EXPERIENCE_DESIGN.md) · [Rent billing](RENT_BILLING.md)

## Resident and landlord priorities

| Journey | Gap found | Release check |
| --- | --- | --- |
| Open the correct home | A service customer with an active tenancy could land in the services overview. Sign-in could discard a selected lease. Unit numbers could look identical across buildings. | An active linked renter reaches My Home, retains a valid selected lease through sign-in and can deliberately switch homes. An unavailable link prompts for a choice before showing payment actions. Landlord, provider and explicit Services entries still work. |
| Respond to a repair | A pending visit or completion could require a trip into Repairs. Older requests were available through individual notifications. | Pending responses link to the exact request and clear when resolved. A renter can browse older reports tied to the selected lease. A different renter or home cannot expose the report or change it. |
| Find the building contact | Owners had no way to publish a contact. Residents could reach emergency copy without a number to call. | An owner can share, update and stop sharing a name and Kenyan phone number. Only the verified renter on the selected current lease can retrieve it. Future, past and unlinked leases return no contact. |
| Get the signed agreement | My Home could display an existing document URL. There was no owner upload and lease-bound private download. | An owner shares or stops sharing a PDF on the exact lease. The linked resident can download it from My Home. An unrelated account cannot read or replace it. An invalid or interrupted replacement preserves the last successful agreement. A stale revocation cannot remove a newer agreement. |

## Design decisions

- AppFolio puts status and repair details one action apart and exposes shared lease files in the property record. Property Meld brings a resident back to the specific appointment when they need to respond. My Home links each pending repair to its exact request and keeps older repairs browsable within their lease. [AppFolio FolioSpace](https://www.appfolio.com/help/foliospace) · [Property Meld resident appointment guide](https://help.propertymeld.com/hc/en-us/articles/45585809468435-Updating-Your-Requested-Appointment-Windows-Resident)
- TenantCloud distinguishes landlord-only and tenant-shared lease attachments. AppFolio provides signed-in access to documents published by the manager. MitaSafi asks the owner for one PDF on the existing lease, where the resident and property are already known. [TenantCloud lease upload](https://support.tenantcloud.com/en/articles/11941623-how-do-i-upload-my-own-lease) · [AppFolio shared documents](https://www.appfolio.com/help/foliospace)
- Buildium exposes manager-provided contact details from the resident account. MitaSafi asks the owner to publish two fields per building. The name tells residents who answers and the phone supplies the call action. Owners can update or remove both. A building with an existing shared contact prefills these fields from that record. [Buildium Resident Site help](https://www.buildium.com/resident-site-help-center/resident-site-help-center/)

## Completion checks

Exercise every changed entry point with the authorized actor, a second home or account, and an expired or revoked relationship as applicable. Check sign-in recovery, retry after a failed save or interrupted upload, repeated submissions, and access to existing historical records. Check keyboard use and widths of 320, 390 and 1,440 pixels. Run the focused component and route tests, apply forward migrations on fresh PostgreSQL, and run the permission suites using authenticated and anonymous roles. Re-run the affected checks after a fix. The release requires green hosted checks on the merged GitHub revision. Production release and smoke checks are tracked separately. [GitHub checks](https://github.com/petermuchendu1000/mitasafi/actions)

An interrupted storage or database response can leave an unreferenced PDF in the private bucket. It is unavailable through My Home. Retain it until an operator confirms that no active agreement references it before cleanup.
