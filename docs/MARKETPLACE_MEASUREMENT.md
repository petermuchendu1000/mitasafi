# Marketplace measurement

Open **Admin → Analytics → Data collection**. The report covers the last 7, 30, or 90 calendar days, including the current day so far. All dates and hours use East Africa Time (Africa/Nairobi, UTC+3). This inventory describes the application code and database schema. Actual coverage depends on the deployed version, migrations, and activity.

**Site journeys** adds an opt-in breakdown of public page visits, entry channels, page-group transitions, approximate active time, scroll depth, outbound action categories and installed web use. Its counts use a separate collection preference and should be read on their own. See the [analytics milestones](ANALYTICS_MILESTONES.md#phase-1--journeys-and-attention).

## Public activity inventory

| Page group       | Recorded events                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------ |
| Home             | Page view, rental link open                                                                |
| Services landing | Page view, provider link open                                                              |
| Service browse   | Page view, search with or without results, filter use, provider link open, comparison open |
| Provider details | Page view, including individual services on the provider profile                           |
| Service request  | Page view, request form open                                                               |
| Rental browse    | Page view, search with or without results, filter use, rental link open                    |
| Rental details   | Page view, inquiry form open                                                               |

Search counts come from successful first-page results for supported search inputs. They include zero-result loads. Unfiltered browsing, subsequent result pages and failed requests do not create search outcome events. The booking form open is counted when the form is displayed. The same person can view pages and take actions repeatedly. These counters measure events.

The browser sends only a recognized page group and action. For each accepted request, the server derives one device category (phone, tablet, desktop, or unknown) from the standard user-agent and low-entropy browser hints already present. The raw headers and exact device model are not written to analytics. Device estimates depend on what browsers disclose. For example, an iPad in desktop mode may appear as a desktop. Known automated agents that reach this endpoint can contribute to the unknown category, and filtering is insufficient to infer human-only traffic.

The database takes the time from the server and atomically increments the existing daily counter and the counter for day, hour, page group, action, and device category. It stores no event-level row, exact interaction timestamp, account or session ID, request headers, or URL. The request uses no credentials or referrer. The ingress enforces the existing temporary IP and process-wide limits. The host may keep separate operational request logs. A daily-only compatibility write can occur during deployment while the analytics gateway still exposes the previous database interface.

## Devices and busiest hours

- Filter both charts by page group and choose all activity, page views, or searches and actions. Searches and actions includes every measured event except page views, including filter use.
- The weekly heatmap shows the number of events in each weekday/hour combination across the selected dates. The peak hour sums that hour across all weekdays. Ties are labeled and the first matching hour is displayed. Windows can contain unequal numbers of weekdays and the current day may be incomplete. These figures describe recorded volumes over the selected dates.
- The device chart shows counts and shares of events, including unknown devices. An unknown device still contributes to the hourly chart. This report cannot count physical devices or distinct people.
- **Days with activity** counts selected dates with at least one event that had a device and hour bucket. **Daily counts only** identifies events with no device or hour detail. Older daily totals cannot reconstruct those dimensions. New coverage starts when the device/hour write reaches the updated database.
- The daily CSV has date, source, page group, event and count. It omits missing interaction rows and includes a zero row for each recorded outcome and day. The separate device/hour CSV follows the selected filters. It gives 168 weekday/hour totals (ISO weekdays 1–7, hours 0–23), four device totals, and a daily-only coverage row. The hour and device rows are two views of the same events. Summing them together double counts activity.
- Reports and downloads require an active admin. Database access is through service-only routines. The UI window limits the report, and the aggregate tables currently have no automated expiry.

## Recorded marketplace outcomes

These totals come from product records and use the date of the relevant milestone. They can include activity from before the optional browser counters launched. One workflow can contribute several milestones.

| Workflow             | Counted milestones and dates                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| Account and provider | Account creation and provider profile creation                                                      |
| Bookings             | Request submitted, booking completed, quote sent and dispute opened                                 |
| Reviews              | Service review submitted                                                                            |
| Rentals              | Inquiry submitted (both intake paths), application submitted and listing publication date on record |
| Payouts              | Payout requested and completed payout processed                                                     |

**Platform analytics** separately reports settled M-Pesa booking count and gross booking value, booking activity and current status, category mix and current active providers. The gross value uses the existing reconciliation and excludes rent and provider payouts. **Provider analytics** uses operational records to report jobs, earnings, bookings by service, request and response activity, and ratings. Published provider social link clicks also feed provider analytics. A click stores the provider, platform, destination origin and click time. The optional analytics preference applies to those clicks.

The active `/listings/[slug]` lookup also maintains a lifetime property view counter. It counts eligible server lookups and can include repeats. It is separate from the optional public analytics stream and its time reporting.

## Product records outside the activity report

The application stores records needed to provide the marketplace. These include account and role information, contact and profile details, saved items and search alerts, listings and provider details, inquiries and bookings, messages and shared files, applications and leases, rent and maintenance requests, reviews, disputes, payments and payouts, verification files, and support or privacy requests. Operational security includes the audit trail. Account data access follows the relevant product and administrative permissions. The public interaction tracker does not copy these records. Outcome reports read only aggregate counts from the applicable sources. The public Privacy Policy describes the categories and uses of personal data. [Privacy Policy source](../src/app/privacy/page.tsx)

The former `analytics_events` and `search_queries` datasets can contain legacy data. Browser writes are disabled and there is no active application writer. Historical raw rows are excluded from these reports and remain subject to the existing privacy workflows.

## Coverage gaps

| Gap                         | What the report cannot answer today                                                                                                                                                                                                                                           |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Acquisition and geography   | How much demand came from each marketing channel, campaign, county, town, category, or price band. The tracker has no acquisition fields or demand segments beyond the page group.                                                                                            |
| Journey and retention       | How many distinct people returned, how often they returned, or which individual visit led to a booking or purchase. Aggregate volumes cannot establish an attributed conversion funnel.                                                                                       |
| Page and workflow coverage  | Most SEO landing, authentication, onboarding and private dashboard actions are outside the public tracker. Product records cover the outcome counts above. Initial steps, validation failures, abandonment, verification steps, and favorites are not counted in this report. |
| Search quality              | Search results and zero results are counted. The report cannot rank which categories or areas most often lack matches, or distinguish slow and failed requests.                                                                                                               |
| Device detail and apps      | Browser family, OS and viewport are not dimensions. Home-screen launches of the web app use the same web counters on measured routes. There is no installed-versus-browser split or native mobile telemetry in this repository.                                               |
| Experience and data quality | There is no centralized real-user page speed, responsiveness, layout shift, error-rate report, or collector health dashboard.                                                                                                                                                 |

The optional analytics preference, Global Privacy Control, and Do Not Track can suppress requests. Disabled scripts, tracking blockers, a lost connection, validation errors, throttling, and failed writes can also reduce counts. The tracker does not replay failed events. The platform cannot infer how many people are missing from these totals. The preference leaves operational marketplace records available for their service purpose.

## Additional measurement priorities

1. Add aggregate collector health (received, accepted, throttled, failed) and record coverage dates for each instrumentation release. Report counts separately from user activity and keep opt-out handling independent.
2. Count onboarding and transaction milestones and categorized failures, including booking, inquiry, listing and verification starts and outcomes. Derive completion time from workflow timestamps where the records support it.
3. Measure service and rental demand with approved category, area and price bands. Capture coarse acquisition and campaign categories where their values can be validated. Use route-level p75 Core Web Vitals and fixed error categories to identify slow and broken flows.

Optional analytics excludes raw search and form text, private messages and uploads, exact location, persistent device identifiers, cross-device linking, fingerprinting, and session replay. Measure additional questions with purpose-built aggregate categories.

## Release and verification

Apply the marketplace signals migration and then the marketplace engagement migration before deploying the application. The engagement migration preserves the original daily interface during rollout. A deployed version and real incoming traffic are required for observed device shares or peak hours. The SQL tests check private privileges, inputs, Nairobi hours, device and hourly counts, filters, and the split between segmented and daily-only historical data.

## Reporting references

Matomo reports hourly activity in the site's time zone. Google Analytics groups traffic by general device category. MitaSafi uses the site time zone, groups device types at intake, and measures aggregate event counts. [Matomo Visitors Times](https://matomo.org/faq/reports/the-visitors-times-report/) · [Google Analytics Tech overview](https://support.google.com/analytics/answer/13820344?hl=en) · [MDN User-Agent reduction](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/User-agent_reduction)
