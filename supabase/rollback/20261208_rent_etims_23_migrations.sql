-- MITASAFI: undo the 23 rent / settlement / eTIMS / eRITS migrations,
-- versions 20261208102500 through 20261208104700 inclusive.
-- Generated from a live dry run against production, then corrected by a
-- rehearsal of this script itself (BEGIN ... measure residue ... ROLLBACK).
-- That rehearsal found four things the first generation missed; see
-- supabase/rollback/README.md for what and why.
-- Run inside your own BEGIN ... COMMIT. It does not open a transaction itself,
-- so you can rehearse it with ROLLBACK first.
--
-- It does NOT restore rows written into the new tables after the apply.
-- Those are gone when the tables are dropped. If real rent data has been
-- written, use a Supabase point-in-time restore instead of this script.

-- 1. ledger
DELETE FROM supabase_migrations.schema_migrations WHERE version IN ('20261208102500','20261208102600','20261208102700','20261208102800','20261208102900','20261208103000','20261208103100','20261208103200','20261208103300','20261208103400','20261208103500','20261208103600','20261208103700','20261208103800','20261208103900','20261208104000','20261208104100','20261208104200','20261208104300','20261208104400','20261208104500','20261208104600','20261208104700');

-- 1b. the pg_cron job and extension that 20261208103000 creates.
-- Production had pg_cron AVAILABLE and preloaded but NOT installed before the
-- apply (pg_extension count 0, cron.job absent), so undoing means removing both.
DO $uncron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      EXECUTE 'SELECT cron.unschedule($1)' USING 'mitasafi-rent-billing';
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'no mitasafi-rent-billing job to unschedule';
    END;
    EXECUTE 'DROP EXTENSION IF EXISTS pg_cron CASCADE';
  END IF;
END
$uncron$;

-- 2. triggers these migrations added to pre-existing tables
DROP TRIGGER IF EXISTS leases_preserve_issued_rent_bills ON public.leases;
DROP TRIGGER IF EXISTS units_preserve_rent_bills_currency ON public.units;

-- 2b. indexes these migrations built on pre-existing tables.
-- Dropping a table cascades to its own indexes, but payments and leases are
-- pre-existing and are never dropped, so these five survive unless named.
-- Measured: a rehearsal of this script without this section left all five
-- standing on the live payments and leases tables.
-- Three further indexes on booking_payments (palpluss_reference_unique,
-- palpluss_transaction_unique, palpluss_recovery_queue) are deliberately
-- absent: every column they use is dropped in section 5, so they fall with
-- it. landlord_erits_confirmed_mpesa_receipt is likewise absent because its
-- expression calls landlord_rent_receipt, which section 4 drops CASCADE.
DROP INDEX IF EXISTS public.rent_normalized_mpesa_receipt;
DROP INDEX IF EXISTS public.rent_legacy_mpesa_reference;
DROP INDEX IF EXISTS public.rent_bill_confirmed_allocations;
DROP INDEX IF EXISTS public.rent_bill_active_leases;
DROP INDEX IF EXISTS public.landlord_erits_rent_cash_month;

-- 3. the 29 tables they created, with their policies, triggers and FKs
DROP TABLE IF EXISTS public.landlord_erits_reviews CASCADE;
DROP TABLE IF EXISTS public.landlord_palpluss_channels CASCADE;
DROP TABLE IF EXISTS public.landlord_rent_billing CASCADE;
DROP TABLE IF EXISTS public.palpluss_webhook_deliveries CASCADE;
DROP TABLE IF EXISTS public.rent_bills CASCADE;
DROP TABLE IF EXISTS public.rent_credit_applications CASCADE;
DROP TABLE IF EXISTS public.rent_credit_lots CASCADE;
DROP TABLE IF EXISTS public.rent_etims_credit_notes CASCADE;
DROP TABLE IF EXISTS public.rent_etims_document_numbers CASCADE;
DROP TABLE IF EXISTS public.rent_etims_enrollments CASCADE;
DROP TABLE IF EXISTS public.rent_etims_invoices CASCADE;
DROP TABLE IF EXISTS public.rent_notice_deliveries CASCADE;
DROP TABLE IF EXISTS public.rent_notice_preferences CASCADE;
DROP TABLE IF EXISTS public.rent_notice_rollout CASCADE;
DROP TABLE IF EXISTS public.rent_notices CASCADE;
DROP TABLE IF EXISTS public.rent_payment_plan_installments CASCADE;
DROP TABLE IF EXISTS public.rent_payment_plans CASCADE;
DROP TABLE IF EXISTS public.rent_settlement_entries CASCADE;
DROP TABLE IF EXISTS public.rent_settlement_entry_conflicts CASCADE;
DROP TABLE IF EXISTS public.rent_settlement_entry_review CASCADE;
DROP TABLE IF EXISTS public.rent_settlement_matches CASCADE;
DROP TABLE IF EXISTS public.rent_settlement_month_snapshots CASCADE;
DROP TABLE IF EXISTS public.rent_settlement_snapshot_payments CASCADE;
DROP TABLE IF EXISTS public.rent_settlement_sources CASCADE;
DROP TABLE IF EXISTS public.tenant_rent_payment_attempts CASCADE;
DROP TABLE IF EXISTS public.tenant_rent_payment_events CASCADE;
DROP TABLE IF EXISTS public.tenant_rent_receipts CASCADE;
DROP TABLE IF EXISTS public.tenant_rent_reversal_events CASCADE;
DROP TABLE IF EXISTS public.tenant_rent_reversal_requests CASCADE;

-- 4. the 143 functions they created.
-- The eleven landlord_erits_* functions below come from 20261208104600 and
-- 20261208104700, the two versions the first generation of this script left
-- out entirely. Signatures read from the live catalog with
-- pg_get_function_identity_arguments, not transcribed from the migrations.
DROP FUNCTION IF EXISTS public.export_landlord_erits_collections(p_actor_id uuid, p_month date, p_scope text) CASCADE;
DROP FUNCTION IF EXISTS public.export_landlord_erits_review(p_actor_id uuid, p_review_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_landlord_erits_collections(p_actor_id uuid, p_month date, p_limit integer, p_offset integer, p_scope text) CASCADE;
DROP FUNCTION IF EXISTS public.get_landlord_erits_review(p_actor_id uuid, p_month date, p_scope text) CASCADE;
DROP FUNCTION IF EXISTS public.guard_landlord_erits_review() CASCADE;
DROP FUNCTION IF EXISTS public.landlord_erits_collection_report(p_actor_id uuid, p_month date, p_limit integer, p_offset integer, p_scope text, p_export boolean) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_erits_collection_rows(p_actor_id uuid, p_month date, p_scope text) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_erits_properties(p_actor_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_erits_review_digest(p_report jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_erits_review_report(p_actor_id uuid, p_month date, p_scope text) CASCADE;
DROP FUNCTION IF EXISTS public.save_landlord_erits_review(p_actor_id uuid, p_month date, p_scope text, p_revision text) CASCADE;

DROP FUNCTION IF EXISTS public.act_on_landlord_mpesa_rent(p_actor_id uuid, p_inbox_id uuid, p_action text, p_lease_id uuid, p_paid_on date, p_period_year integer, p_period_month integer, p_verified boolean, p_reason text) CASCADE;
DROP FUNCTION IF EXISTS public.activate_landlord_rent_billing(p_actor_id uuid, p_first_period date) CASCADE;
DROP FUNCTION IF EXISTS public.apply_booking_palpluss_transaction(p_reference text, p_transaction_id uuid, p_channel_id uuid, p_phone text, p_amount numeric, p_currency text, p_status text, p_receipt text) CASCADE;
DROP FUNCTION IF EXISTS public.apply_rent_credits_after_issuance() CASCADE;
DROP FUNCTION IF EXISTS public.apply_rent_credits_for_lease(p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.apply_rent_notice_receipt(p_channel text, p_provider_id text, p_status text, p_delivery_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.apply_tenant_rent_payment(p_provider_transaction_id uuid, p_merchant_reference text, p_status text, p_amount numeric, p_currency text, p_receipt text, p_occurred_at timestamp with time zone, p_channel_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.apply_tenant_rent_payment_evidence(p_provider_transaction_id uuid, p_merchant_reference text, p_status text, p_amount numeric, p_currency text, p_receipt text, p_occurred_at timestamp with time zone, p_channel_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.bind_tenant_rent_payment(p_attempt_id uuid, p_provider_transaction_id uuid, p_merchant_reference text, p_channel_id uuid, p_amount numeric, p_currency text) CASCADE;
DROP FUNCTION IF EXISTS public.cancel_rent_etims_credit_note(p_actor_id uuid, p_note_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.capture_rent_credit_from_payment() CASCADE;
DROP FUNCTION IF EXISTS public.capture_tenant_rent_receipt() CASCADE;
DROP FUNCTION IF EXISTS public.claim_booking_palpluss_recovery() CASCADE;
DROP FUNCTION IF EXISTS public.claim_due_tenant_rent_payment_polls(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.claim_palpluss_webhook_deliveries(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.claim_rent_etims_credit_notes(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.claim_rent_etims_invoices(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.claim_rent_notice_deliveries(p_limit integer, p_channels text[]) CASCADE;
DROP FUNCTION IF EXISTS public.claim_tenant_rent_payment_poll(p_actor_id uuid, p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.close_rent_settlement_months(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.decide_rent_payment_plan(p_actor_id uuid, p_plan_id uuid, p_action text) CASCADE;
DROP FUNCTION IF EXISTS public.disable_rent_notice_contact(p_delivery rent_notice_deliveries) CASCADE;
DROP FUNCTION IF EXISTS public.eligible_missing_rent_bill_periods(p_lease leases, p_through date) CASCADE;
DROP FUNCTION IF EXISTS public.ensure_tenant_rent_bill(p_actor_id uuid, p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.export_landlord_rent_settlements(p_actor_id uuid, p_month date) CASCADE;
DROP FUNCTION IF EXISTS public.fail_tenant_rent_payment_start(p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.find_landlord_mpesa_rent_matches(p_actor_id uuid, p_inbox_ids uuid[]) CASCADE;
DROP FUNCTION IF EXISTS public.finish_rent_etims_credit_note(p_id uuid, p_token uuid, p_status text, p_note_number text, p_issued_on date, p_verification_code text) CASCADE;
DROP FUNCTION IF EXISTS public.finish_rent_etims_invoice(p_id uuid, p_token uuid, p_status text, p_invoice_number text, p_issued_on date, p_verification_code text) CASCADE;
DROP FUNCTION IF EXISTS public.finish_rent_notice_delivery(p_delivery_id uuid, p_claim_token uuid, p_outcome text, p_provider_id text) CASCADE;
DROP FUNCTION IF EXISTS public.get_landlord_rent_credit_holds(p_actor_id uuid, p_attempt_ids uuid[]) CASCADE;
DROP FUNCTION IF EXISTS public.get_landlord_rent_etims(p_actor_id uuid, p_limit integer, p_offset integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_landlord_rent_etims_credit_notes(p_actor_id uuid, p_invoice_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_landlord_rent_notice_delivery(p_actor_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_landlord_rent_settlements(p_actor_id uuid, p_month date, p_limit integer, p_offset integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_my_rent_notices(p_actor_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_rent_etims_credit_note_document(p_actor_id uuid, p_note_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_rent_etims_document(p_actor_id uuid, p_bill_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_rent_payment_plans(p_actor_id uuid, p_side text, p_bill_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_tenant_rent_bill_checkout(p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_tenant_rent_checkout(p_actor_id uuid, p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_tenant_rent_etims(p_actor_id uuid, p_bill_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_tenant_rent_etims_credit_notes(p_actor_id uuid, p_bill_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_tenant_rent_etims_list(p_actor_id uuid, p_limit integer, p_offset integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_tenant_rent_payment(p_actor_id uuid, p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_tenant_rent_payment_receipt(p_actor_id uuid, p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_tenant_rent_reversal(p_actor_id uuid, p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.guard_rent_etims_credit_note() CASCADE;
DROP FUNCTION IF EXISTS public.guard_rent_etims_document_number() CASCADE;
DROP FUNCTION IF EXISTS public.guard_rent_etims_enrollment() CASCADE;
DROP FUNCTION IF EXISTS public.guard_rent_etims_invoice() CASCADE;
DROP FUNCTION IF EXISTS public.guard_rent_settlement_source() CASCADE;
DROP FUNCTION IF EXISTS public.guard_tenant_rent_attempt_bill() CASCADE;
DROP FUNCTION IF EXISTS public.guard_tenant_rent_attempt_plan() CASCADE;
DROP FUNCTION IF EXISTS public.import_landlord_mpesa_rent(p_actor_id uuid, p_receipt text, p_amount numeric, p_receipt_date date, p_bill_ref text, p_phone text, p_payer_name text) CASCADE;
DROP FUNCTION IF EXISTS public.ingest_rent_settlement_entry(p_source_id uuid, p_external_id text, p_posted_on date, p_amount numeric, p_currency text, p_receipt text) CASCADE;
DROP FUNCTION IF EXISTS public.issue_due_rent_bills(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.issue_my_rent_bills(p_actor_id uuid, p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.issue_rent_bill_batch(p_landlord_id uuid, p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.issue_rent_bills_for_lease(p_lease leases, p_through date, p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_rent_receipt(p_receipt text) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_rent_receipt_candidates(p_actor_id uuid, p_receipt text) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_rent_settlement_collection_rows(p_actor_id uuid, p_month date) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_rent_settlement_feed_rows(p_actor_id uuid, p_month date) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_rent_settlement_month_valid(p_month date) CASCADE;
DROP FUNCTION IF EXISTS public.landlord_rent_settlement_snapshot(p_actor_id uuid, p_month date) CASCADE;
DROP FUNCTION IF EXISTS public.legacy_tenant_rent_checkout_quote(p_actor_id uuid, p_lease_id uuid, p_period_start date) CASCADE;
DROP FUNCTION IF EXISTS public.list_landlord_rent_reversals(p_actor_id uuid, p_limit integer, p_offset integer, p_status text) CASCADE;
DROP FUNCTION IF EXISTS public.match_rent_settlement_entry(p_entry_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.prepare_tenant_rent_bill_payment(p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer, p_bill_id uuid, p_expected_balance numeric, p_amount numeric, p_phone text) CASCADE;
DROP FUNCTION IF EXISTS public.prepare_tenant_rent_payment(p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer, p_expected_amount numeric, p_phone text) CASCADE;
DROP FUNCTION IF EXISTS public.prepare_tenant_rent_plan_payment(p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer, p_bill_id uuid, p_expected_balance numeric, p_amount numeric, p_phone text, p_plan_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.preserve_issued_rent_bills_on_lease_change() CASCADE;
DROP FUNCTION IF EXISTS public.preserve_rent_bills_on_unit_currency_change() CASCADE;
DROP FUNCTION IF EXISTS public.propose_rent_payment_plan(p_actor_id uuid, p_bill_id uuid, p_installments jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.queue_rent_etims_invoices(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.queue_rent_notices(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.read_tenant_rent_bill_checkout(p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer) CASCADE;
DROP FUNCTION IF EXISTS public.read_tenant_rent_checkout_without_credits(p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer) CASCADE;
DROP FUNCTION IF EXISTS public.recheck_rent_etims_credit_note(p_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.recheck_rent_etims_invoice(p_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.reconcile_rent_settlement_entries(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.record_landlord_rent_payment(p_actor_id uuid, p_lease_id uuid, p_amount numeric, p_payment_type text, p_payment_method text, p_payment_date date, p_period_year integer, p_period_month integer, p_reference text, p_notes text, p_receipt text) CASCADE;
DROP FUNCTION IF EXISTS public.recover_due_rent_credits(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.reject_booking_palpluss_start(p_payment_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.rent_active_payment_plan(p_bill_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.rent_bill_accepts_partial(p_landlord_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.rent_bill_credit_total(p_bill_id uuid, p_as_of date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_bill_matches_lease_dates(p_lease leases, p_period date, p_today date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_bill_paid_total(p_lease_id uuid, p_period date, p_as_of date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_bill_plan_balance(p_bill_id uuid, p_as_of date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_bill_plan_funding(p_bill_id uuid, p_as_of date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_credit_is_held(p_attempt_id uuid, p_attempt_status text, p_review_reason text) CASCADE;
DROP FUNCTION IF EXISTS public.rent_credit_lot_used(p_attempt_id uuid, p_as_of date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_credit_payer_is_current(p_lease_id uuid, p_payer_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.rent_credit_reversal_submitted(p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.rent_etims_credit_note_approved(p_invoice rent_etims_invoices, p_now timestamp with time zone) CASCADE;
DROP FUNCTION IF EXISTS public.rent_etims_credit_note_room(p_invoice rent_etims_invoices) CASCADE;
DROP FUNCTION IF EXISTS public.rent_etims_credit_note_window(p_invoice rent_etims_invoices, p_today date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_etims_credit_notes_display(p_invoice_id uuid, p_issued_only boolean) CASCADE;
DROP FUNCTION IF EXISTS public.rent_etims_enrollment_current(p_enrollment rent_etims_enrollments, p_now timestamp with time zone) CASCADE;
DROP FUNCTION IF EXISTS public.rent_etims_invoice_display(p_invoice rent_etims_invoices, p_unit_label text, p_tenant boolean) CASCADE;
DROP FUNCTION IF EXISTS public.rent_etims_invoice_page(p_actor_id uuid, p_side text, p_limit integer, p_offset integer) CASCADE;
DROP FUNCTION IF EXISTS public.rent_etims_invoice_unit(p_invoice rent_etims_invoices, p_actor_id uuid, p_side text) CASCADE;
DROP FUNCTION IF EXISTS public.rent_lease_credit_balances(p_lease_id uuid, p_actor_id uuid, p_as_of date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_notice_actor_active(p_actor_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.rent_notice_contact(p_actor_id uuid, p_channel text) CASCADE;
DROP FUNCTION IF EXISTS public.rent_notice_delivery_batch(p_limit integer, p_channels text[], p_now timestamp with time zone) CASCADE;
DROP FUNCTION IF EXISTS public.rent_notice_external_open(p_kind text, p_now timestamp with time zone) CASCADE;
DROP FUNCTION IF EXISTS public.rent_notice_obligation(p_bill_id uuid, p_renter_id uuid, p_kind text, p_today date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_notice_obligation(p_bill_id uuid, p_renter_id uuid, p_kind text, p_today date, p_plan_id uuid, p_due_on date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_notice_receipt_allowed(p_attempt_id uuid, p_renter_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.rent_payment_plan_bill_pending(p_lease_id uuid, p_period_start date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_payment_plan_bill_scope(p_bill_id uuid, p_today date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_payment_plan_installment_input(p_value jsonb, p_today date) CASCADE;
DROP FUNCTION IF EXISTS public.rent_payment_plan_progress(p_plan rent_payment_plans, p_balance numeric) CASCADE;
DROP FUNCTION IF EXISTS public.rent_payment_plan_proposal_current(p_plan rent_payment_plans, p_today date, p_renter_id uuid, p_can_propose boolean, p_cash numeric, p_credit numeric) CASCADE;
DROP FUNCTION IF EXISTS public.rent_payment_plan_quote(p_bill_id uuid, p_actor_id uuid, p_balance numeric) CASCADE;
DROP FUNCTION IF EXISTS public.request_rent_etims_credit_note(p_actor_id uuid, p_invoice_id uuid, p_kind text, p_amount numeric, p_reason text, p_request_key uuid) CASCADE;
DROP FUNCTION IF EXISTS public.request_tenant_rent_reversal(p_actor_id uuid, p_attempt_id uuid, p_reason text) CASCADE;
DROP FUNCTION IF EXISTS public.require_landlord_rent_actor(p_actor_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.reserve_booking_palpluss_payment(p_booking_id uuid, p_customer_id uuid, p_reference text, p_channel_id uuid, p_phone text, p_idempotency_key uuid) CASCADE;
DROP FUNCTION IF EXISTS public.reserve_tenant_rent_payment(p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer, p_bill_id uuid, p_expected_balance numeric, p_amount numeric, p_phone text) CASCADE;
DROP FUNCTION IF EXISTS public.reserve_tenant_rent_payment(p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer, p_bill_id uuid, p_expected_balance numeric, p_amount numeric, p_phone text, p_plan_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.resume_rent_credits_after_attempt() CASCADE;
DROP FUNCTION IF EXISTS public.set_my_rent_notice_channel(p_actor_id uuid, p_channel text) CASCADE;
DROP FUNCTION IF EXISTS public.stop_rent_notice_whatsapp(p_phone text, p_received_at timestamp with time zone) CASCADE;
DROP FUNCTION IF EXISTS public.tenant_rent_attempt_payload(p_attempt tenant_rent_payment_attempts) CASCADE;
DROP FUNCTION IF EXISTS public.tenant_rent_cash_checkout_quote(p_actor_id uuid, p_lease_id uuid, p_period_start date) CASCADE;
DROP FUNCTION IF EXISTS public.tenant_rent_checkout_quote(p_actor_id uuid, p_lease_id uuid, p_period_start date) CASCADE;
DROP FUNCTION IF EXISTS public.tenant_rent_confirmed_receipt_data(p_attempt tenant_rent_payment_attempts) CASCADE;
DROP FUNCTION IF EXISTS public.update_tenant_rent_reversal(p_actor_id uuid, p_attempt_id uuid, p_action text, p_case_reference text) CASCADE;

-- 5. columns they added to pre-existing tables
ALTER TABLE public.booking_payments
  DROP COLUMN IF EXISTS collection_gateway,
  DROP COLUMN IF EXISTS palpluss_channel_id,
  DROP COLUMN IF EXISTS palpluss_last_checked_at,
  DROP COLUMN IF EXISTS palpluss_reference,
  DROP COLUMN IF EXISTS palpluss_transaction_id;
ALTER TABLE public.leases      DROP COLUMN IF EXISTS rent_billing_active_from;
ALTER TABLE public.mpesa_inbox DROP COLUMN IF EXISTS receipt_date;

-- 6. the mpesa_inbox policies they replaced, restored exactly as captured
DROP POLICY IF EXISTS mpesa_inbox_owner_read ON public.mpesa_inbox;
CREATE POLICY mpesa_inbox_landlord_all ON public.mpesa_inbox AS PERMISSIVE FOR ALL TO authenticated
  USING (landlord_id = auth.uid()) WITH CHECK (landlord_id = auth.uid());
CREATE POLICY mpesa_inbox_staff_read ON public.mpesa_inbox AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS ( SELECT 1 FROM public.property_staff s
    WHERE s.user_id = auth.uid() AND s.status = 'active'
      AND s.access_invoice = ANY (ARRAY['all'::text, 'view'::text])
      AND public.mpesa_inbox.landlord_id = s.landlord_id));

-- 7. the grants they revoked, restored exactly as captured
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.payments TO anon, authenticated, service_role;
GRANT SELECT, DELETE ON public.mpesa_inbox TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.mpesa_inbox TO service_role;

-- 7b. the COLUMN-level grants on mpesa_inbox.
-- 20261208102500 revokes INSERT and UPDATE per column through a dynamic DO
-- block, so the revoke never appears as literal GRANT/REVOKE text and the
-- capture above, read from information_schema.role_table_grants, missed it.
-- Column privileges live in pg_attribute.attacl, a separate catalog from
-- pg_class.relacl, so the table-level GRANT on the line above restores
-- nothing for them. Without this block the restored mpesa_inbox_landlord_all
-- policy is dead weight: RLS filters rows for a privilege the role holds, it
-- never confers one, so every client write failed with 42501 and the landlord
-- paste intake had no working path at all.
-- Mirrors 20260360000000_mpesa_inbox.sql lines 137-147 exactly, including the
-- four excluded columns: granting UPDATE on landlord_id would break that
-- migration's has_column_privilege assertion. Runs after section 5 has
-- dropped receipt_date, so the added column is not granted back.
-- Measured against production inside a rollback transaction: restores
-- authenticated INSERT 0 -> 15 and UPDATE 0 -> 15 and widens nothing else.
DO $colgrants$
DECLARE cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ') INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'mpesa_inbox'
     AND column_name NOT IN ('id', 'landlord_id', 'created_at', 'updated_at');
  EXECUTE format('GRANT INSERT (%s) ON public.mpesa_inbox TO authenticated', cols);
  EXECUTE format('GRANT UPDATE (%s) ON public.mpesa_inbox TO authenticated', cols);
END
$colgrants$;

-- 8. the one pre-existing function they redefined, restored to its original body
CREATE OR REPLACE FUNCTION public.expire_stale_booking_payments(p_older_than interval DEFAULT '00:15:00'::interval, p_booking_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  expired_count integer;
BEGIN
  UPDATE public.booking_payments SET status = 'failed',
    failure_reason = CASE WHEN mpesa_checkout_request_id IS NULL
      THEN 'expired: no provider reference was ever recorded (possible orphan)'
      ELSE 'expired: no settlement received within the STK window' END,
    failed_at = now(), needs_reconciliation = needs_reconciliation OR mpesa_checkout_request_id IS NULL,
    reconciliation_note = CASE WHEN mpesa_checkout_request_id IS NULL
      THEN COALESCE(reconciliation_note, 'Orphan: expired with no checkout id. Verify the original charge in the provider portal.')
      ELSE reconciliation_note END,
    metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
      'expired_at', now(), 'orphan', mpesa_checkout_request_id IS NULL
    )
  WHERE status IN ('pending', 'processing') AND created_at < now() - p_older_than
    AND (p_booking_id IS NULL OR booking_id = p_booking_id);
  GET DIAGNOSTICS expired_count = ROW_COUNT;
  RETURN expired_count;
END
$function$;
