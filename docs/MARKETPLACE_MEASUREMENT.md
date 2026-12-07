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

**Platform analytics** separately reports settled M-Pesa booking count and gross booking value, booking activity and current status, category mix and current active providers. The gross value uses the existing reconciliation and excludes rent and provider payouts. **Provider analytics** shows aggregate profile, service, request form and contact link activity alongside jobs, bookings, reconciled payments and reviews. Published provider social link clicks also feed provider analytics. A social link click stores the provider, platform, destination origin and click time. The optional analytics preference applies to those clicks. **Landlord analytics** shows aggregate public listing views, saves, shares and form opens alongside submitted inquiries, applications, recorded rent and current occupancy. The partner reports only show data tied to the signed-in account's business or rental portfolio. [Provider and rental measurement definitions](ANALYTICS_MILESTONES.md#phase-6--service-provider-analytics)

The active `/listings/[slug]` lookup also maintains a lifetime property view counter. It counts eligible server lookups and can include repeats. It is separate from the optional public analytics stream and its time reporting.

## Product records outside the activity report

The application stores records needed to provide the marketplace. These include account and role information, contact and profile details, saved items and search alerts, listings and provider details, inquiries and bookings, messages and shared files, applications and leases, rent and maintenance requests, reviews, disputes, payments and payouts, verification files, and support or privacy requests. Operational security includes the audit trail. Account data access follows the relevant product and administrative permissions. The public interaction tracker does not copy these records. Outcome reports read only aggregate counts from the applicable sources. The public Privacy Policy describes the categories and uses of personal data. [Privacy Policy source](../src/app/privacy/page.tsx)

The former `analytics_events` and `search_queries` datasets can contain legacy data. Browser writes are disabled and there is no active application writer. Historical raw rows are excluded from these reports and remain subject to the existing privacy workflows.

## Expanded admin reports

| Report                     | What it adds                                                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Site journeys              | Public page groups, broad entry channels, adjacent movements, estimated active time, scroll milestones, outbound action categories and detected standalone web launches. |
| Marketplace progression    | Booking and application cohorts tied to actual records, documented milestones and current states, provider response and rental decision timing.                          |
| Search demand              | Matches, no matches and unavailable responses by market, area, category, budget, and area plus category.                                                                 |
| Site experience            | Web Vitals rating distributions and their 75th-percentile rating, browser error categories, and accepted measurements across collectors.                                 |
| Acquisition and onboarding | First observed and returning browser arrivals, approved campaign tags, and sign-up, sign-in and provider setup actions.                                                  |

[Detailed definitions and milestones](ANALYTICS_MILESTONES.md)

## Remaining coverage limits

| Area                       | Limits                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Acquisition and browsing   | Entry channels and approved campaign arrivals are counted. Campaign-to-order attribution, browser history, subsequent external browsing and other tabs are outside the report.                                                                    |
| People and retention       | Repeat arrivals use a 30-day browser marker. The reports cannot count distinct or returning people or connect a specific visit to a completed order.                                                                                              |
| Page and workflow coverage | The onboarding report measures in-app sign-in, sign-up and provider setup steps, and Google handoffs. Joined abandonment, post-handoff Google outcomes, verification, favorites and private dashboard actions remain outside the browser tracker. |
| Search quality             | Search demand analyzes approved filters and separates failed result loads from no matches. It cannot identify the most frequent raw search phrases or link individual search observations to purchases.                                           |
| Device and apps            | The device buckets are estimates. Site journeys distinguishes detected standalone web launches. Browser version, device model, OS version, and native app telemetry are outside this repository’s measurements.                                   |
| Collection and reliability | The report observes stored counts, field ratings and reported error categories. Blocked, disabled, lost or stopped requests do not expose a complete attempt denominator.                                                                         |

Global Privacy Control, Do Not Track and the analytics preferences can suppress collection. Disabled scripts, blockers, lost connections, validation errors, throttling and failed writes can reduce counts. The tracker does not replay failed events. Older optional data may cover fewer dimensions. Raw search and form text, private messages and uploads, exact location, persistent device identifiers, cross-device linking, fingerprinting and session replay are excluded from the optional analytics streams. Operational outcomes use the separate records that support marketplace workflows.

## Release and verification

Apply the marketplace migrations in order from `20261208101500_marketplace_signals.sql` through `20261208102400_landlord_marketplace_analytics.sql` before deploying the application that reads them. The engagement migration preserves the original daily interface during rollout. New optional dimensions start with accepted activity after release and have no raw-event backfill. The report window is a query limit. The aggregate counter tables currently have no automated expiry.

## Reporting references

Matomo reports hourly activity in the site's time zone. Google Analytics groups traffic by general device category. MitaSafi uses the site time zone, groups device types at intake, and measures aggregate event counts. [Matomo Visitors Times](https://matomo.org/faq/reports/the-visitors-times-report/) · [Google Analytics Tech overview](https://support.google.com/analytics/answer/13820344?hl=en) · [MDN User-Agent reduction](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/User-agent_reduction)
