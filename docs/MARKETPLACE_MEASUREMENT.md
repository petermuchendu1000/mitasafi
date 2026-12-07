# Marketplace measurement

Open **Admin → Analytics → Data collection** for 7-, 30-, and 90-day views, daily charts, page-level counts, and aggregate CSV exports. The selected period includes today so far. All dates use East Africa Time.

## Interaction collection

Public events contain two fixed values, `surface` and `event`. The database increments a single daily counter for a recognised pair. The request carries no credentials or referrer. The counter contains no account, device, or session identifier. Hosts may retain separate request logs for operations. The ingress uses the existing in-memory IP limiter plus a process-wide limit and sends neither the IP nor any other request header to the database.

| Page group | Events |
| --- | --- |
| Home | Page view, rental link open |
| Services landing | Page view, provider link open |
| Service browse | Page view, search with or without results, filters, provider link open, comparison open |
| Provider details | Page view |
| Service request | Page view, request form open |
| Rental browse | Page view, search with or without results, filters, rental link open |
| Rental details | Page view, inquiry form open |

Search counts come from results pages and booking form opens are counted when the form is displayed. Counts can include repeated actions. The report shows event volume and excludes unique visitors, cross-device identity, and conversion attribution. Browser privacy signals and the **Analytics preference** in the privacy policy suppress optional interaction requests. No historic raw event data is imported into the new counters. Older tables remain available to the existing privacy workflows.

The same preference suppresses outbound click counts for provider social links. These remain in the provider’s own dashboard. New click records use the published provider, platform, destination origin and timestamp. The old referrer, browser and session fields are no longer populated.

## Recorded outcomes

Workflow totals come from source records and are available for the selected period, including activity before this feature ships. Account and provider totals use their creation dates. Bookings use request and completion timestamps. Quotes use their sent timestamp. Disputes, reviews, inquiries and applications use their creation timestamps. Rental inquiries include both intake paths. Listings use the recorded publication date. Payout requests use the request date and paid payouts use the processing date on completed payout records. A single transaction can contribute several workflow counts. Settled booking value continues to use the existing Platform analytics reconciliation logic.

The report exposes only aggregate counts to active admins. CSV contains day, source, page group, event key and count. For interaction rows, absence of a pair for a day means zero was recorded. Recorded outcomes include zero rows for each day in the selected period. The browser tracker does not replay failed events, so interactions that never reach the counter cannot be recovered. The operational source records are unaffected by interaction measurement preferences.
