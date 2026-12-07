# MitaSafi analytics milestones

## What we benchmarked

| Platform         | Approach                                                                                     | Application to MitaSafi                                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Meta             | Named business events such as view content, search, lead and purchase                        | Define each marketplace milestone once. Count genuine booking and application outcomes from their source records.                       |
| Amazon           | Catalog and search analytics show demand, result engagement and downstream purchasing stages | Compare demand with available supply using rental and service segments. Keep transactional progression tied to the underlying request.  |
| Google Analytics | Landing pages, adjacent steps, foreground engagement, scroll and outbound actions            | Report public page-group transitions, sources of entry, engaged time and broad action categories. Keep the unit of measurement visible. |

[Meta Pixel standard events](https://business-auth.facebook.com/business/tools/meta-pixel) · [Amazon Brand Analytics](https://sell.amazon.com/blog/brand-analytics) · [Google Analytics pages and path exploration](https://support.google.com/analytics/answer/12926732) · [Google Analytics engagement](https://support.google.com/analytics/answer/11109416) · [Google Analytics automatic events](https://support.google.com/analytics/answer/9234069)

## Scope and measurement rules

MitaSafi can observe an incoming referral when the browser provides it, navigation on the site and outbound links clicked there. It reports those events as finite categories. A page cannot see independent browsing in other tabs or subsequent pages on another site. The project measures aggregate product activity. It leaves out cross-site profiles, device fingerprints, session replay, precise cursor movements, raw search text, and private page or message content. [MDN same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy) · [MDN referrer policy](https://developer.mozilla.org/en-US/docs/Web/Security/Practical_implementation_guides/Referrer_policy) · [Kenya Data Protection Act](https://odpc.go.ke/wp-content/uploads/2024/02/TheDataProtectionAct__No24of2019.pdf#page=18)

Optional browser analytics stays first-party. Journey, demand and experience measurement require the browser's **Allow journey analytics** preference. Global Privacy Control, Do Not Track and the basic analytics switch take precedence. Requests carry no account credentials or referrer. Database counters contain approved dimensions and totals. Operational transaction reporting is computed separately from protected marketplace records and returns aggregates to active administrators.

## Phase 1 — Journeys and attention

1. Inventory public surfaces and approved observations. Implement a closed contract at the browser, ingress and database.
2. Count public page visits, first observed entries by channel, and adjacent page-group movements. Group outbound link clicks by category. Distinguish browser from standalone home-screen web exposure where browser signals allow it.
3. Measure estimated active time in visible, focused tabs with a 30-second inactivity cutoff. Count 25%, 50%, 75% and 90% scroll milestones once per eligible page visit.
4. Ship **Admin → Analytics → Journeys** with 7/30/90-day periods, a time trend, per-page totals, movement pairs, channels, outbound actions, and private CSV. Verify browser signals, report access, validity, responsive layouts, zero states and write concurrency before proceeding.

Visits are public route loads. Scroll counts reflect browser scrolling, which can include in-page jump links. Outbound counts capture supported links on those pages, including the two listing WhatsApp share controls. An outbound action records the attempted activation. Active time summarizes eligible foreground time and has no user-level session key. A short-lived document state tracks only the current route and previously eligible route group. Daily time sums use the date the measurement reaches the database.

## Phase 2 — Marketplace progression

1. Define service request and rental application cohorts by the day a record enters the workflow. Derive stages from the same record and related business records. Record the ordering, window and payment semantics in the report.
2. Distinguish lifecycle milestones from current state and report modelled branches separately when quoting or payment is optional. Avoid cross-table conversion rates where the source records lack a reliable link.
3. Validate admin access, finance semantics, terminal/open states, and history with controlled SQL fixtures and browser checks.

**Marketplace progression** groups requests and applications by their original submission date. Outcomes shown for those cohorts can arrive after the selected period. More recent requests have had less time to progress. Service milestones are evidenced independently by timestamps and history. Quotes and settled M-Pesa payments apply to specific workflows. Booking status groups are current, and a booking can have a recorded completion even if it is subsequently reopened. Rental application statuses are current. Decision-time percentiles use current approvals or rejections with recorded decision dates. Response-time percentiles use the first evidenced reply. Both show their sample size. Rental applications have no verified link to a signed lease in this report.

The `quoted` metric counts bookings with a recorded quote and can include quotes saved before sending failed. The `responded` metric requires a recorded provider response, a booking history transition that establishes a reply, or evidence the customer viewed or responded to a quote. Response-time percentiles only use a recorded reply time. A customer’s later interaction confirms a reply existed and does not supply its timing.

## Phase 3 — Demand and search availability

1. Measure successful first result pages and search failures by approved catalogue categories, location group and price band where the search UI supports those fields. A free-text field may trigger an observation without contributing its text.
2. Report no-match counts, share and volume by segment and business line. Keep browse-only and error outcomes identifiable. Do not infer search-to-purchase attribution from unrelated totals.
3. Exercise both normal search entry points and the zero-result and error branches. Validate dimensions at both the API and storage boundaries.

**Search demand** counts first result pages for a substantive rental or service search or filter. Generic browsing, sort-only changes and later result pages are outside the measure. The observations report matches, no matches or an unavailable response. No-match share uses successful result pages as its denominator. The selected public area describes the market searched. The report can combine area and category. It keeps aggregate counts for area, category and budget so dimensions can overlap without being added together. Known local area aliases are grouped under a town, and unsupported locations or categories land in an Other bucket. Unsupported budget limits use Custom range. Free text can qualify a search without entering any counter. EAT days and aggregate CSV rows cover the selected window.

## Phase 4 — Experience and collection quality

1. Add coarse field Web Vitals buckets, using the established thresholds for LCP, INP and CLS. Report sample sizes and coverage along with quality. [Web Vitals thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds)
2. Explain coverage from observed counts, collector successes and any available error signals. Browser blockers, opt-outs and offline events still prevent knowing the total number of missed events.
3. Review the full contract, data storage, controls, admin views, jobs and supported failure cases. Apply migrations before publishing the application. Keep production release separate from repository verification.

**Site experience** reports field LCP (largest content load), INP (interaction responsiveness) and CLS (layout stability) under the Web Vitals library's standard rating bands. It shows the rating category at the 75th percentile and sample size for each metric. The library is loaded in the browser only for eligible public document loads with analytics enabled. The initial route and query must remain eligible. Soft navigation and back-forward cache ratings are excluded. INP requires an eligible interaction. Browsers without the required measurement support can supply fewer metrics. The report omits exact performance values and JavaScript error details. Browser error notices are capped at one per kind and public page group in each document. Device estimates use the same coarse categories as Data collection. [Google Web Vitals](https://web.dev/articles/vitals) · [Web Vitals library](https://github.com/GoogleChrome/web-vitals)

The collector coverage table counts successful writes from the stored baseline, journey, demand, and experience totals. It uses the whole platform even when a device is selected. A single search contributes one demand observation to this table. Report breakdowns represent alternative groupings of the same observation. A journey active-time observation is one timing sample, with seconds counted in the separate journey report. Old periods can have zero counts before a collector shipped. Throttling and database write failures emit at most one fixed warning per collector and error type each minute on each process. Process logs provide a failure signal and cannot count missed visitors or reconstruct lost events.

## Phase 5 — Acquisition and onboarding

**Admin → Analytics → Acquisition and onboarding** shows first observed and returning browser arrivals, tagged campaign arrivals, and which sign-up, sign-in and provider setup steps succeed or encounter problems. It has 7-, 30- and 90-day views and an admin-only CSV export. The report uses the separate **Allow acquisition and onboarding analytics** switch. It starts off even if the existing journey setting is enabled. Turning off anonymous analytics disables both optional settings.

| Measurement            | Definition                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First observed arrival | A public document opens from outside MitaSafi or without a referrer, and the browser has no arrival marker. Known reloads and back/forward loads are excluded.                                                                                                                                                                                            |
| Returning browser      | A qualifying arrival finds the same fixed marker set within the last 30 days. A 30-minute marker limits closely spaced visits to one browser entry. A shared or cleared browser can change the classification.                                                                                                                                            |
| Campaign arrival       | A qualifying public document opens with one `utm_campaign` value. Recognized values are `rentals_launch`, `services_launch`, `provider_recruitment`, `landlord_recruitment`, and `marketplace_newsletter`. Unrecognized values go to `other_tagged`. Raw values are discarded. Campaign arrivals are counted independently of the browser entry cooldown. |
| Sign-up and sign-in    | Opened screens, submitted actions, SMS requests accepted, Google handoffs, successful in-app SMS or account setup outcomes, validation or rejection, and unavailable flows. An SMS request outcome confirms provider acceptance. A Google handoff shows the redirect began.                                                                               |
| Provider setup         | Opened screens, submitted actions, a saved provider setup, validation failure, and an unavailable screen or save. The saved marker includes an already saved choice. No selected account type is sent.                                                                                                                                                    |

For an owned link, put one approved tag on the destination, for example `/properties?utm_campaign=rentals_launch`. Tagged arrivals describe traffic. A tag does not link a later booking to a campaign, and a referrer can be absent. The browser markers have the same value for every browser and are omitted from the measurement request. The endpoint accepts only a category and a matching bucket. It sends no campaign URL, phone, SMS code, error text, cookie value or account identifier to analytics storage.

A person can launch several actions within one screen, including SMS resend or verification, Google handoff, and account confirmation. The screen and action counts identify friction. They cannot establish how many distinct visitors abandoned a joined funnel. Installed web use appears in Site journeys and this repo contains no native app to instrument. [Google on acquisition scope](https://support.google.com/analytics/answer/14731736) · [Google recommended events](https://support.google.com/analytics/answer/9267735) · [ODPC data protection principles](https://www.odpc.go.ke/rights-of-a-data-subject/index.html)

## Phase 6 — Service provider analytics

The provider dashboard separates public profile reach, booking work, payments, payouts, and reviews. Upwork’s reporting separates profile activity from proposals and earnings. MitaSafi follows that distinction and measures the work created by its own booking model. [Upwork Stats and Trends](https://support.upwork.com/hc/en-us/articles/211062968-How-to-use-your-Upwork-stats-and-trends)

Public reach counts include profile and service detail views, an opened request form, and Call or WhatsApp link activations. The event contains only the public business identifier and an approved action. The collector uses the standard analytics preference, Global Privacy Control and Do Not Track. Only rendered public surfaces record activity, with available owner previews excluded. The collection date uses Africa/Nairobi time. These signals do not identify customers or establish that a call, message or booking happened. The existing provider social link stream is reported separately.

Booking requests use their submission dates. Cohort statuses and first response timing are scoped to those requests. Completions that happened in the window and settlements posted in the window have their own event dates. Gross captured M-Pesa, provider credits, platform fees and completed payouts represent different parts of the payment process. The original capture can remain visible after a refund. Reviews count eligible public ratings in the period. All reads derive the business from the signed-in provider, including CSV exports.

## Phase 7 — Landlord and agency analytics

**Landlord → Analytics** shows marketplace activity across the rental listings, buildings and units owned by the signed-in landlord or agency account. It adds a 7-, 30-, 90- or 180-day view, per-listing comparisons and a private CSV. Operational Reports remains available. Airbnb's host reporting separates listing engagement from booking and occupancy statistics. MitaSafi uses the same distinction for rental demand, applications and portfolio operations. [Airbnb hosting performance](https://www.airbnb.com/help/article/2500) · [Airbnb occupancy and rates](https://www.airbnb.com/help/article/2714)

| Measurement | Definition |
| --- | --- |
| Listing reach | Views of eligible public listings, successful saves or shares through the listing controls, and actual inquiry or application form opens. A sign-in prompt is outside application form opens. A person can generate more than one event. |
| Inquiries | Submitted listing inquiries, including historical records from the original inquiry table, dated within the East Africa Time window. |
| Applications | Submissions dated within the period, with their current statuses. Decision times use valid recorded approval or rejection timestamps for those submissions and include the sample size. |
| Recorded rent | Positive confirmed rent payments by payment date on owned leases and KES units. Deposits, other charges, unconfirmed payments and units without a KES currency are excluded. This is the rent ledger total. |
| Portfolio | Current occupancy based on unit status, published inventory, and live leases. Live leases include active and pending-signature records. Upcoming expiry covers those with a recorded end date from today through 30 days ahead. |
| Listing comparison | Marketplace activity sorted by inquiries, applications, then views, with 20 listings per page. Report totals cover the whole portfolio. The CSV includes portfolio totals, the selected period's daily activity and the displayed listing page. |

The public collector accepts only the public listing ID and an approved event. It respects the anonymous analytics switch, Global Privacy Control and Do Not Track. Available owner previews are excluded. The date uses Africa/Nairobi. Older `/properties/[id]` links redirect before the listing renders, so a visit is measured on the destination page. Existing lifetime listing counters measure a separate stream. Reach events start after release. The system cannot use them to connect a specific visit, save or share to a signed lease. Search traffic and private messages are outside the account report. Existing assigned-property staff permissions do not extend to agency-wide analytics and exports.

## Adding measurements

Define the product decision, what triggers the event, and the unit before adding a counter. Add the smallest set of closed dimensions to the browser contract, validation, and database write together. Use a new replay-safe migration for dimension changes and keep older readers working during rollout. Extend the admin report and CSV, document the new coverage and its privacy preference, and test actual page paths, excluded cases, access, failure and concurrency. Signed business actions should use their authoritative product record when it already captures the result.
