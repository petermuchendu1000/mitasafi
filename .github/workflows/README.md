# CI

## What runs, and what it is for

Before this existed, nothing ran the tests. 549 jest tests and 9 SQL regression
suites — including the proofs for several SEV-0 money and security defects —
were executed only when someone remembered to run them by hand.

### `quality`

| Step                  | Why                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm ci`              | Fails on a lockfile that disagrees with package.json, which is itself worth checking                                                                               |
| `tsc --noEmit`        | Has repeatedly caught real breakage here: a renamed export, a nullable type reaching a consumer, an RPC signature that drifted from the database after a migration |
| `jest --ci`           | 549 tests                                                                                                                                                          |
| SQL runner self-test  | Checks the suite runner's own parser before trusting it to report on anything                                                                                      |
| Idempotency self-test | Same, for the replay checker's compare logic                                                                                                                       |

### `database`

Spins up `postgres:17`, applies the Supabase surface the migrations assume
(`supabase/ci/bootstrap.sql`), applies all 100 migrations from nothing, runs the
9 SQL suites, then replays every migration to check it can be re-applied.

**Both jobs have now been run end to end** against a real PostgreSQL 16 server:
bootstrap, a from-scratch apply of all 100 migrations, 9/9 suites with 108
assertions, and the replay check. The GitHub runner uses postgres **17**, which
is the one remaining untested difference.

Running it for the first time found three things that the earlier
"reasoned, not observed" version of this file had warned about:

1. **`bootstrap.sql` was missing the `supabase_realtime` publication.** Four
   migrations do `ALTER PUBLICATION supabase_realtime ADD TABLE ...`, which is
   a hard ERROR when the publication does not exist. The whole job failed at
   migration 9 of 100. Fixed in `bootstrap.sql`.

2. **`run-sql-suites.mjs` could never report a pass.** It used `execFileSync`
   and read only the return value — but each suite delivers its verdict through
   `RAISE EXCEPTION`, so psql prints it to **stderr**, and under
   `ON_ERROR_STOP=0` psql then exits **zero**, so the `catch` block that was
   meant to recover stderr never ran. Every suite came back as "no verdict
   line", passing suites included. The parser self-test could not see this,
   because the parser was never the bug. Now uses `spawnSync` and reads both
   streams; the self-test gained the two real-world stderr shapes.

3. **26 of the 100 migrations are not replayable.** See below.

### The replay check, and why it is a budget

`scripts/ci/check-migration-idempotency.mjs`.

Re-applying the tree fails on 26 migrations: legacy `CREATE POLICY` without a
preceding drop, `ADD CONSTRAINT` without `IF NOT EXISTS`,
`ALTER PUBLICATION ADD TABLE` for an already-published table, a
`CREATE OR REPLACE VIEW` whose column order changed. None of that is caused by
any change under review, and fixing all 26 is its own piece of work.

A step that is red on every run is a step someone switches off. So the measured
set lives in `supabase/ci/non-idempotent-migrations.txt` and the script fails on
**movement**:

- a migration **not** in the baseline that fails to replay — the regression
  worth catching, a new migration that cannot reach staging
- a migration **in** the baseline that now replays cleanly — fixed, so take it
  off the list, because a stale baseline stops being evidence

Both directions were checked with a real mutant: an added `CREATE TABLE`
migration exits 1, a phantom baseline entry exits 1, the unmodified tree
exits 0.

## Why the SQL suites need a runner rather than `psql -f`

Every suite ends in `RAISE EXCEPTION '..._RESULT pass=N fail=M'`. The exception
is deliberate: it forces the suite's fixtures to roll back, so the tests leave
nothing behind and are safe against any environment.

The consequence is that the verdict arrives on stderr, inside an `ERROR:` line,
and psql's exit code carries no information about whether the assertions
passed. Wiring the suites to a plain `psql -f` step would give a check that can
never pass; adding `|| true` would give one that can never fail.

`scripts/ci/run-sql-suites.mjs` parses the verdict line instead, and treats all
three of these as failures:

- `fail > 0`
- no verdict line at all (the suite did not run)
- `pass == 0` (a suite that asserts nothing is not a suite)

Run `npm run test:sql:self` to check the parser itself.

That the suites can also go RED was checked, not assumed: reinstating
`profiles_public_read USING (true)` on the test database fails 4 assertions in
`profile_read_scope_test.sql` and the runner exits 1.

## The from-scratch migration run is a real check

Migrations were applied to the live project in a different order during
development, so "the ledger matches the directory" is not evidence that a
clean-room apply works. If two migrations have an ordering dependency, this job
is where it surfaces — before a new environment hits it.

## Running the database checks locally

`scripts/ci/local-pg.sh` builds a throwaway cluster, applies every migration
from scratch and runs the suites against it:

```
scripts/ci/local-pg.sh up       # cluster + bootstrap + all migrations
scripts/ci/local-pg.sh suites   # the SQL regression suites
scripts/ci/local-pg.sh idem     # the replay check
scripts/ci/local-pg.sh down
```

**This is not a convenience.** Until it existed, the `database` job was the
only place the suites ever ran, so a change could be written, reviewed, applied
to the live project and pushed before anything exercised it. That is how a
foreign key on `booking_status_history.changed_by` reached production: it would
have blocked every system-initiated booking status change, because
`auto_log_booking_status_change()` writes a nil-uuid sentinel into that column
when `app.current_user_id` is unset, which is the case for anything cron
drives. On the live project it applied cleanly and all of its own guards
passed — `bookings` and `profiles` are both empty there, so nothing could
fail. Ten of thirteen suites failed the first time they ran against a schema
built from scratch.

The general form: **"idempotent against the live database" and "applies
correctly from scratch" are different properties, and only the second one
exercises the triggers.** An empty table cannot violate a constraint, so a
migration validated only against an empty production schema has been validated
against almost nothing.

Two things to know before reaching for it:

- It needs a Postgres **server**, not just `psql`. On Debian-family systems the
  server binaries live in `/usr/lib/postgresql/<major>/bin` and are **not on
  PATH**, so `which postgres` finding nothing does not mean it is missing.
- **The major version may not match.** CI runs `postgres:17` and the live
  project is 17.x; locally you get whatever is installed, and the script prints
  it. A pass here is strong evidence, not identical evidence.

`initdb` refuses to run as root, so when run as root the script creates an
unprivileged account and puts the data directory in that account's home — a
scratch path may sit under parents the new user cannot traverse, which `initdb`
reports as "could not access directory" rather than as a permissions problem.

## Not wired, and why

**Linting.** `eslint` 9 is installed with no config (`eslint.config.*` and
`.eslintrc.*` are both absent), and `next lint` was removed in Next 16 — the
old `npm run lint` printed `Invalid project directory provided, no such
directory: .../lint` and **exited 0**, a check that could never fail. The script
now calls `eslint` directly, so it fails honestly until a flat config is added.
Adding that config is a separate piece of work: it will surface a large backlog
and should not be smuggled into a CI change.

**Prettier.** `prettier --check .` currently reports **575 files**. Making it a
blocking gate would mean a mass reformat unrelated to any change under review.
The pre-commit hook formats staged files, so the backlog drains as files are
touched.

**Secrets.** Neither job needs any. The database job uses a throwaway container;
nothing points at the live project.

## Public contact delivery

`POST /api/contact` records a private submission and returns its reference after the database commits. The page keeps an unchanged draft on the same request ID when a reply is lost. Support messages go to the configured support inbox. Other topics go to the configured contact inbox. Operators reply to the visitor’s address through `Reply-To`.

Sign-in and sign-in method cases go to Support through the same private queue. Each has a heading in the stored message and the same reference shown to the person submitting it. Receipt confirms intake. Route any account change to authorized Support for identity verification. Use the reply address to contact the visitor and the reference to find the request. Keep passwords and one-time codes out of the case.

The app attempts delivery after the response. `contact-delivery.yml` calls the bearer-protected worker every five minutes to retry messages still due and run queue cleanup. It uses the existing `SITE_URL` and `CRON_SECRET` GitHub secrets. The deployed app needs the matching `CRON_SECRET`, `RESEND_API_KEY`, and the public-contact migration. Verify the forwarding rules for both configured inboxes during rollout.

`sent` counts messages accepted by Resend. The mail body and the `contact_reference` tag carry the visitor’s reference for investigation. `queued` counts messages scheduled for another attempt. `failed`, `expired`, and storage errors fail the scheduled run, which reports aggregate counts.

Open **Admin → Contact review** to inspect failed handoffs. Enter the visitor’s full reference to open a specific case. Compare the reference with the inbox or provider evidence and record **Needs follow-up** or **Handled**. Cases marked for follow-up stay in the Follow-up view and can move to Handled once addressed. Reviews record the operator and time. Use the existing support workflow for correspondence and verify identity before making account or financial changes.

Retries use the same provider key and stop within 23 hours of submission, inside Resend’s documented 24-hour deduplication window. Successful rows clear the original name, email, and message. The batch worker purges remaining queue records once they reach seven days. [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Saved search alerts

Rental alerts run on the hourly, daily and weekly schedules in `search-alerts.yml`. `search-alerts-recovery.yml` runs every five minutes to process work left in the queue. Both use `SITE_URL` and `CRON_SECRET`. Deploy the search alert migrations with the app before running either workflow.

Email confirmation and delivery use `RESEND_API_KEY`. Set a stable `SEARCH_ALERT_LINK_SECRET` so confirmation and opt-out links stay valid across cron credential rotations. The app falls back to `CRON_SECRET` for link signing if the dedicated secret is absent. Existing saved searches remain available after the migration, with delivery waiting for new confirmation. Signed-in users can resend email confirmation from Saved searches. Guests can subscribe again from Rentals. Guest receipts keep existing subscriptions private. Guests can request another link after the 15-minute cooldown.

SMS requires account phone verification, explicit opt-in, `SEARCH_ALERTS_SMS_ENABLED=true`, `SMS_ENABLED=true` and `HASHBACK_API_KEY`. Set `SMS_SENDER_ID` to a registered sender, or leave it empty to use the account default. “Last sent” records provider acceptance, which Hashback reports only by returning a message id. A send that already started can finish after someone pauses or deletes a search. [Hashback SMS API](https://www.hashback.co.ke/docs/sms)

The queue freezes each digest so retries keep the same matches and email provider key. Email retries stop within 23 hours. Uncertain SMS attempts require review because the provider may have accepted the message before the response was lost. Workflow summaries count accepted sends, retries, errors and review items. An operator with service access can check `search_alert_digests` against provider records before resolving uncertain attempts. [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Listing availability alerts

People can request one email when a paused or rented property appears again on MitaSafi. An email address that matches a confirmed account can start an alert immediately. Other addresses confirm through a signed email link. Account-linked alerts can also add an in-app notice. People can stop an alert from the listing or a signed email link.

Apply the listing waitlist migration and deploy the matching app together. The old waitlist entries remain in place and need fresh consent before they can send. `listing-waitlist.yml` calls the authenticated worker every five minutes with `SITE_URL` and `CRON_SECRET`. The app needs the matching `CRON_SECRET`, `RESEND_API_KEY`, and a stable `LISTING_WAITLIST_LINK_SECRET`. If the dedicated key is absent, the app signs links with a `CRON_SECRET` of at least 16 characters.

The queue rechecks consent and visible listing status before attempting delivery. A listing can still change after a provider request starts. Each email uses the same provider key and message on retry within a 23-hour window. `emailAccepted` counts emails accepted by Resend and `inApp` counts committed or already-present notifications for the same listing update. A provider outage leaves email jobs queued and the workflow reports the missing configuration while processing in-app jobs separately. An operator can compare records in `listing_waitlist_delivery` with provider evidence when an attempt needs review. [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Weekly household laundry

Customers can start a bounded weekly series on the eligible household laundry offer. The first request and series are stored together. Later requests go through the usual provider quote and customer payment steps for each visit. Pausing a series stops future generation. Each request already created stays available from Bookings.

Apply the recurring laundry migration and deploy the app before enabling the feature. `WEEKLY_LAUNDRY_ENABLED=true` enables the weekly option and the authenticated generation endpoint. `WEEKLY_LAUNDRY_CRON_ENABLED=true` enables the GitHub workflow, which uses the existing `SITE_URL` and `CRON_SECRET` secrets and runs every 15 minutes.

The worker reports generated and skipped requests and whether more are due. A retry selects only unprocessed times. Late slots are skipped so an outage does not create a batch of past pickup requests. Verify first submission, request generation, and pause/resume with synthetic accounts before live activation.

## Building notice retention

Building notices expire from resident and owner content views after 30 days. Withdrawal clears the text in the write transaction. The retention worker clears stored text after expiry and deletes the remaining receipt at 90 days from publication. It returns aggregate counts.

After an approved rollout, apply the building notice migration and deploy the matching app. Enable `BUILDING_NOTICES_PRUNE_CRON_ENABLED=true` in GitHub to run `building-notice-retention.yml` daily at 03:11 Nairobi time using the existing `SITE_URL` and `CRON_SECRET` secrets. The same workflow has a manual run for recovery. Each run processes up to four batches of 500 candidates and reports whether more remain. If it reports a backlog after four batches, run it again after reviewing the job output. Notice text becomes unavailable to both views at the expiry time while a backlog is cleared.

## Resident message retention

Conversation views show the past 90 days while both participants retain access to the current lease. The retention worker clears expired message text and removes remaining send receipts at 180 days. Erasure or a change to the lease’s participants clears the affected content in the same database transaction.

After an approved migration and app rollout, enable `LEASE_MESSAGES_PRUNE_CRON_ENABLED=true` in GitHub. `lease-message-retention.yml` uses the existing `SITE_URL` and `CRON_SECRET` secrets and runs daily at 03:26 Nairobi time. Each run processes up to four batches of 500 rows and reports aggregate counts. If it reports a remaining backlog, run the same workflow again after reviewing the counts. Expired message text stays outside the read window while the queue clears. [Resident messages](../../docs/LEASE_MESSAGES.md)

## Service provider withdrawals

The provider wallet holds the requested amount when a withdrawal is created. An authorized MitaSafi admin can queue an eligible M-Pesa withdrawal from its detail page. Eligibility requires the requested number to match the provider's currently verified account phone and the full amount to remain held. Requests outside the automatic flow use the existing evidence-based admin review.

Apply both withdrawal migrations and deploy the matching app before enabling the schedule. Configure `PROVIDER_PAYOUT_ACCOUNT` on the server with `merchantId`, `channelId`, `dispatchKeyId`, `dispatchApiKey`, `readKeyId` and `readApiKey`. Use a dedicated platform payout merchant and channel. The dispatch key needs approval enabled and the exact scopes `channels:read`, `transactions:read` and `payouts:write`. The independent read key needs `transactions:read` and `wallets:read`. The worker validates the credential used at each step. Check funding for the payout amount in the B2C wallet and the fee in the service wallet. [PalPluss account and approval setup](https://docs.palpluss.com/guides/mcp-keys) [PalPluss B2C payout](https://docs.palpluss.com/api-reference/b2c/payout)

Register the public HTTPS callback domain for the payout merchant in PalPluss. Set `PROVIDER_PAYOUT_WEBHOOK_SECRET` on the app to that domain's signing secret. Use the separate merchant's secret. The callback path is `/api/payments/palpluss/provider-payout-webhook`. A signed success callback supplies the receipt when the transaction lookup omits it. The worker still verifies the same transaction and wallet debit before changing the balance or status. [PalPluss callbacks](https://docs.palpluss.com/guides/webhooks) [PalPluss webhook signatures](https://docs.palpluss.com/guides/webhook-signing)

`PROVIDER_PAYOUT_MONITORING_ENABLED=true` enables the worker. `PROVIDER_PAYOUT_DISPATCH_ENABLED=true` also allows new dispatches. Set repository variable `PROVIDER_PAYOUT_WORKER_ENABLED=true` to let `provider-payouts.yml` call the authenticated endpoint every five minutes with `SITE_URL` and `CRON_SECRET`. Both app flags default to off. Turning off only dispatch pauses new submissions while monitoring continues. The worker reports aggregate outcomes.

The admin can take an item out of the automatic queue until a send starts. Once a send starts, its reference and wallet hold identify that attempt. When PalPluss requests approval, use the link on the admin detail page to review the amount and full recipient in the merchant console. Approvals expire after 15 minutes. A waiting approval or accepted request leaves the money held until reconciliation finds an outcome. [PalPluss approval status](https://docs.palpluss.com/api-reference/approvals/get)

The worker marks a withdrawal paid after it verifies the transaction, M-Pesa receipt and matching B2C wallet debit. It restores the held amount once when PalPluss proves the exact approval ended without execution, rejects the original request with a documented immediate refusal, or credits the full amount back. Service-wallet fee entries are separate. Recent paid withdrawals get daily reversal checks for 30 days. Long-running open cases are checked less often so new transfers can move forward. Admins can request a fresh read-only check from the detail page when investigating a case. [PalPluss transaction lifecycle](https://docs.palpluss.com/guides/transaction-lifecycle) [PalPluss wallet history](https://docs.palpluss.com/api-reference/account/wallet-history)

For a missing or conflicting result, investigate the `PW-` reference and any recorded approval or transaction ID in PalPluss. Rechecks only read provider records. The worker keeps the hold when evidence is incomplete. Wallet history reads have a fixed pagination budget, so some older records may need investigation in the merchant console or with PalPluss support. Each attempt binds the configured merchant, channel and key IDs. Plan credential changes around open cases and the reversal monitoring window so the worker can still read evidence for those attempts.
