# Rollback scripts

One script per production migration batch, generated from a live dry run
rather than written by hand, and tested before the batch was applied.

## How each one is produced and proved

The batch is applied inside `BEGIN ... ROLLBACK` against production, the
catalog is diffed before and after, and the script is generated from that
diff. It is then proved by a second transaction that applies the batch,
runs the script, and diffs the result against the starting state across
tables, columns, function bodies (by md5 of `prosrc`), policies (including
their `USING` and `WITH CHECK` text), grants, triggers, extensions and the
migration ledger. The script is only trusted once every one of those
diffs comes back empty.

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

## 20261208_rent_etims_21_migrations.sql

Undoes `20261208102500` through `20261208104500`:

- 28 tables and the 132 functions they came with
- 2 triggers added to `leases` and `units`
- 7 columns added to `booking_payments`, `leases` and `mpesa_inbox`
- the `mpesa_inbox` policy replacement, restoring `mpesa_inbox_landlord_all`
  and `mpesa_inbox_staff_read` as they were
- the `payments` and `mpesa_inbox` grant revocations
- `expire_stale_booking_payments`, the one pre-existing function the batch
  redefined, restored to its original body
- the `pg_cron` extension and the `mitasafi-rent-billing` job
- the 21 ledger rows

Run it inside your own `BEGIN ... COMMIT`. It opens no transaction of its
own, so you can rehearse it with `ROLLBACK` first.
