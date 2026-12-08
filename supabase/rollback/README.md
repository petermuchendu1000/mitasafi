# Rollback scripts

One script per production migration batch, generated from a live dry run
rather than written by hand, and tested before the batch was applied.

## How each one is produced and proved

The batch is applied inside `BEGIN ... ROLLBACK` against production, the
catalog is diffed before and after, and the script is generated from that
diff. It is then proved by a second transaction that applies the batch,
runs the script, and diffs the result against the starting state across
tables, columns, function bodies (by md5 of `prosrc`), policies (including
their `USING` and `WITH CHECK` text), table grants, column grants,
indexes, triggers, extensions and the migration ledger. The script is only
trusted once every one of those diffs comes back empty.

Two of those dimensions, column grants and indexes, are on that list
because the first script generated this way got them wrong. Read
`information_schema.role_table_grants` and you see table privileges only;
column privileges live in `pg_attribute.attacl` and need
`role_column_grants`. Likewise, a generator that reverses `CREATE TABLE`
with `DROP TABLE ... CASCADE` covers every index on a table the batch
created, and no index the batch added to a table that already existed.
Both blind spots are silent: the generated script runs without error and
reports success.

So a script is also rehearsed against itself. Run it inside
`BEGIN ... ROLLBACK` and, before the rollback, measure what is still
standing: the indexes it should have dropped, the privileges it should
have restored, the ledger count it should have reached. Then run the whole
round trip in one transaction, script followed by a re-apply of the batch,
and check the catalog comes back to where it started. A faithful rollback
leaves a state the batch can be applied onto again.

Generating it from the database rather than from the migration files
matters: the files say what was intended, the catalog says what actually
landed. The `pg_cron` job in `20261208103000` is the example. It is
created by a `DO` block that skips itself when the extension is not
preloaded, so reading the file alone does not tell you whether a job
exists to unschedule. The dry run does.

## What a rollback script does not do

It restores the **schema**, not the **data**. Dropping a table drops its
rows. If real rows have been written since the apply, use a Supabase
point-in-time restore instead, and treat the script as documentation of
exactly what the batch changed.

## 20261208_utility_deposit_refund_15_migrations.sql

Undoes `20261208104800` through `20261208106200`, the utility billing,
lease deposit, move-out and deposit refund batch:

- 13 tables and the 74 functions they came with
- 18 triggers added to `payments`, `leases`, `booking_payments`,
  `provider_payouts` and `tenant_rent_payment_attempts`
- 1 index built on the pre-existing `payments` table
- the 15 ledger rows

There is no restore section, and that is a measurement rather than an
omission. The in-transaction diff for "present before the apply, absent
after" came back empty: this batch drops nothing, revokes nothing,
replaces no pre-existing function body and changes no grant or policy.

A local from-scratch build was tried as the generator first and rejected.
It disagrees with production on things this batch has nothing to do with,
4 extensions and `anon`/`authenticated` grants on the `tenant_self` and
`tenant_private_notes` views, so a script generated from it would have
revoked grants the batch never created. The diff that produced this script
was taken inside a single production transaction instead: capture the
catalog, apply all 15, capture it again, diff, roll back.

Proved by round trip before the batch was applied: apply all 15, run this
script, then diff the full catalog against the pre-apply capture across
tables, functions, triggers, indexes, columns, table grants, column
grants, policies and extensions. All 21,497 rows came back identical, with
the ledger at 200 and the `payments` and `leases` row counts unchanged.
The gate was then shown to fail: deleting just the `DROP INDEX` line made
it report `leftover: INDEX|payments|lease_deposit_legacy_ledger`, which is
the same gap class that went undetected in the batch below.

## 20261208_rent_etims_23_migrations.sql

Undoes `20261208102500` through `20261208104700`:

- 29 tables and the 143 functions they came with
- 5 indexes built on `payments` and `leases`, which already existed and so
  are never dropped
- 2 triggers added to `leases` and `units`
- 7 columns added to `booking_payments`, `leases` and `mpesa_inbox`
- the `mpesa_inbox` policy replacement, restoring `mpesa_inbox_landlord_all`
  and `mpesa_inbox_staff_read` as they were
- the `payments` and `mpesa_inbox` grant revocations, at table level and at
  column level
- `expire_stale_booking_payments`, the one pre-existing function the batch
  redefined, restored to its original body
- the `pg_cron` extension and the `mitasafi-rent-billing` job
- the 23 ledger rows

### What the first version of this script got wrong

It was committed covering 21 versions and 4 of those dimensions short. A
rehearsal against production found four faults, each measured rather than
argued:

1. It stopped at `20261208104500`, but `20261208104600` and
   `20261208104700` are applied too. Running it left 11 `landlord_erits_*`
   functions, the `landlord_erits_reviews` table and 2 ledger rows behind.
2. It restored `mpesa_inbox` privileges at table level only, so
   `authenticated` came back with 0 column-level INSERT and 0 UPDATE
   instead of 15 and 15. The restored `mpesa_inbox_landlord_all` policy
   cannot supply those: RLS filters rows for a privilege a role already
   holds, it never grants one. Every client write would have failed with
   42501, and the RPCs that replaced the direct path are dropped by the
   same script, so the landlord paste intake would have had no working
   route at all. This was the one fault that broke a feature rather than
   leaving residue.
3. It had no `DROP INDEX` anywhere, so 5 indexes the batch added to the
   pre-existing `payments` and `leases` tables survived: write
   amplification on the busiest money table, a schema that no longer
   matches a clean rebuild, and 5 squatted index names.
4. The file name said 21 migrations and the header said so too.

Three indexes on `booking_payments` and one on `payments` are deliberately
not named in the script. Every column the `booking_payments` three use is
dropped in section 5, and the fourth, `landlord_erits_confirmed_mpesa_receipt`,
is an expression index over `landlord_rent_receipt`, which section 4 drops
`CASCADE`. All four were measured falling on their own.

Verified by rehearsal: the repaired script leaves 0 of those 9 indexes,
restores INSERT and UPDATE on 15 columns each, leaves 0 `erits` functions
and tables, and lands the ledger on 177 from 200. The round trip, script
then re-apply of all 23 in one transaction, returns all 9 indexes, all 11
`erits` functions, ledger 200 and the `payments` row count unchanged, in
2.8 seconds.

Run it inside your own `BEGIN ... COMMIT`. It opens no transaction of its
own, so you can rehearse it with `ROLLBACK` first.
