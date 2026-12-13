# MitaSafi delivery record

This record follows the work from the entry screen to the person who receives the result. It records verified gaps and release evidence without assigning a completion percentage to the project.

## Current delivery

| Journey | Source and verification |
| --- | --- |
| A customer receives, accepts and pays the revised provider price | The quote booking handoff records the agreed version and preserves that price through confirmation and completion. The quote regression uses a synthetic payment reservation. [Quote decline](https://github.com/petermuchendu1000/mitasafi/pull/4) · [Versioned acceptance](https://github.com/petermuchendu1000/mitasafi/pull/5) · [Quote send and completion](https://github.com/petermuchendu1000/mitasafi/pull/6) |
| A linked resident reaches the right home and completes resident tasks | My Home routes linked residents, preserves selected leases at sign-in, shows pending repairs and older history, and handles owner-published contacts and private lease PDFs. The PostgreSQL access tests include an unrelated actor and an unlinked tenant. [Acceptance record](MY_HOME_DELIVERY.md) · [My Home release](https://github.com/petermuchendu1000/mitasafi/pull/8) |
| A landlord records a decision and the applicant receives it | Shortlisted, approved, and declined decisions create an applicant-owned in-app notice in the decision transaction. The link opens the exact application even when newer applications have moved it off the first page. [Application decision release](https://github.com/petermuchendu1000/mitasafi/pull/9) |
| An assigned provider schedules a follow-up | A rejected replacement preserves the original visit. The winning transaction records one active reservation and one customer receipt. Separate PostgreSQL sessions exercised both a competing booking and an exact retry. [Provider scheduling release](https://github.com/petermuchendu1000/mitasafi/pull/10) |
| An administrator investigates a failed contact handoff | Contact review opens the submitted reference, offers a private follow-up or handled state, and audits each staff action. The retained message expires with the original intake record. [Contact review release](https://github.com/petermuchendu1000/mitasafi/pull/11) · [Contact delivery runbook](../.github/workflows/README.md#public-contact-delivery) |
| A household arranges weekly laundry pickups | The eligible household offer accepts an opt-in weekly series. Future requests use the usual quote and payment approval for each visit. A customer can pause or resume the series and open every generated visit from Bookings. Real overlapping workers and repeat submissions exercise single creation. A refresh starts a new form session. The customer can check the series list for the earlier request before starting again. [Weekly laundry release](https://github.com/petermuchendu1000/mitasafi/pull/12) · [Worker runbook](../.github/workflows/README.md#weekly-household-laundry) |
| A business requests its first commercial laundry batch | Four catalog offers capture an owned site, requirements, estimated volume, cadence and requested windows. The assigned provider sends a quote through the standard approval and payment flow. [Commercial laundry](COMMERCIAL_LAUNDRY.md) |
| An owner publishes an operational notice to residents of one building | From the building dashboard, the owner publishes or withdraws a notice. My Home shows the board for the exact selected lease. The notice expires after 30 days. [Building notices release](https://github.com/petermuchendu1000/mitasafi/pull/13) · [Retention workflow](../.github/workflows/README.md#building-notice-retention) |
| A resident and owner exchange messages about an active lease | The owner turns on Resident messages in Settings. A linked resident opens the exact home’s conversation. Either participant can send text and the recipient gets an in-app notification linking to the same lease. [Resident messages release](https://github.com/petermuchendu1000/mitasafi/pull/14) · [Resident messages](LEASE_MESSAGES.md) |
| An administrator approves and schedules a brand post | The publishing queue stores approvals, the Nairobi schedule and dispatch receipts. Synthetic validation covers overlapping workers and response ambiguity. Live Buffer activation awaits the brand-account selection and connection. [Social publishing release](https://github.com/petermuchendu1000/mitasafi/pull/6) · [Social publishing runbook](SOCIAL_PUBLISHING.md) |

## How a change closes

1. Follow the actual entry point through validation, authorization, database state, and the downstream role. Identify which part previously failed and add a check that would have exposed the failure.
2. Exercise success, invalid or stale input, a repeat request, and a different actor. If work can overlap, reproduce the race using two isolated database sessions. Use synthetic credentials or provider sandboxes for payment and delivery checks.
3. Check affected interfaces by keyboard and at 320, 390 and 1,440 pixels. Capture the consequential states, including how a person recovers.
4. Pass the repository checks, then verify the exact merge commit with GitHub Actions. Verify production separately after approval for the relevant migrations, rollout, and external actions. [GitHub Actions](https://github.com/petermuchendu1000/mitasafi/actions)

## Verified gaps that remain

- The weekly series applies to the household offer. Commercial laundry supports a first-batch quote. Repeat commercial scheduling still needs agreed cadence, pickup and return capacity, and price approval for future visits. [Commercial laundry](COMMERCIAL_LAUNDRY.md)
- Resident messages cover linked residents and lease owners. Staff messaging permissions are still recorded for future use. [Landlord settings backlog](LANDLORD_SETTINGS_BACKLOG.md)
- Production rollout evidence is separate for payments, contact delivery, listing waitlist and automated social publishing. A hosted CI pass proves the source and simulated database checks for its exact revision. [Rent collections](PALPLUSS_COLLECTIONS.md) · [Worker runbook](../.github/workflows/README.md)
