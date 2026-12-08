-- MITASAFI: undo the 15 utility / lease-deposit / move-out / refund migrations,
-- versions 20261208104800 through 20261208106200 inclusive.
--
-- Generated from a diff taken INSIDE a production transaction: capture the
-- catalog, apply all 15, capture it again, diff, roll back. Not from the
-- migration files, and not from a local from-scratch build. The local build
-- was tried first and rejected: it differs from production in ways this batch
-- has nothing to do with (4 extensions, and anon/authenticated grants on the
-- tenant_self and tenant_private_notes views), so a script generated from it
-- would have revoked grants the batch never created.
--
-- The measured delta is purely additive. The diff for "present before, absent
-- after" came back empty: this batch drops nothing, revokes nothing, replaces
-- no pre-existing function body and changes no policy. So this script has no
-- restore section, and that absence is a measurement, not an oversight.
--
-- Run inside your own BEGIN ... COMMIT. It opens no transaction itself, so you
-- can rehearse it with ROLLBACK first.
--
-- It restores the schema, not the data. Dropping a table drops its rows. If
-- real deposit, refund or utility records have been written since the apply,
-- use a Supabase point-in-time restore instead and treat this as documentation
-- of exactly what the batch changed.

-- 1. ledger
DELETE FROM supabase_migrations.schema_migrations WHERE version IN ('20261208104800','20261208104900','20261208105000','20261208105100','20261208105200','20261208105300','20261208105400','20261208105500','20261208105600','20261208105700','20261208105800','20261208105900','20261208106000','20261208106100','20261208106200');

-- 2. the 18 triggers the batch added to tables that already existed.
-- These do not fall with anything else: their tables are pre-existing and are
-- never dropped here.
DROP TRIGGER IF EXISTS booking_guard_deposit_cross_transaction ON public.booking_payments;
DROP TRIGGER IF EXISTS booking_guard_utility_cross_transaction ON public.booking_payments;
DROP TRIGGER IF EXISTS guard_deposit_cross_receipt ON public.booking_payments;
DROP TRIGGER IF EXISTS guard_refund_cross_receipt ON public.booking_payments;
DROP TRIGGER IF EXISTS guard_refund_cross_transaction ON public.booking_payments;
DROP TRIGGER IF EXISTS guard_utility_cross_receipt ON public.booking_payments;
DROP TRIGGER IF EXISTS guard_verified_lease_deposit ON public.leases;
DROP TRIGGER IF EXISTS guard_deposit_cross_receipt ON public.payments;
DROP TRIGGER IF EXISTS guard_refund_cross_receipt ON public.payments;
DROP TRIGGER IF EXISTS guard_utility_cross_receipt ON public.payments;
DROP TRIGGER IF EXISTS guard_verified_utility_ledger ON public.payments;
DROP TRIGGER IF EXISTS lease_deposit_guard_ledger ON public.payments;
DROP TRIGGER IF EXISTS guard_deposit_cross_receipt ON public.provider_payouts;
DROP TRIGGER IF EXISTS guard_refund_cross_receipt ON public.provider_payouts;
DROP TRIGGER IF EXISTS guard_utility_cross_receipt ON public.provider_payouts;
DROP TRIGGER IF EXISTS guard_refund_cross_transaction ON public.tenant_rent_payment_attempts;
DROP TRIGGER IF EXISTS rent_guard_deposit_cross_transaction ON public.tenant_rent_payment_attempts;
DROP TRIGGER IF EXISTS rent_guard_utility_cross_transaction ON public.tenant_rent_payment_attempts;

-- 3. the one index the batch built on a pre-existing table.
-- DROP TABLE cascades to a table's own indexes; public.payments is not dropped
-- here, so this one has to be named or it survives the rollback.
DROP INDEX IF EXISTS public.lease_deposit_legacy_ledger;

-- 4. the 13 tables the batch created, with their policies, triggers and FKs
DROP TABLE IF EXISTS public.lease_deposit_payment_attempts CASCADE;
DROP TABLE IF EXISTS public.lease_deposit_receipts CASCADE;
DROP TABLE IF EXISTS public.lease_deposit_refund_authorizations CASCADE;
DROP TABLE IF EXISTS public.lease_deposit_refund_consents CASCADE;
DROP TABLE IF EXISTS public.lease_deposit_refund_evidence_events CASCADE;
DROP TABLE IF EXISTS public.lease_deposit_refund_settlements CASCADE;
DROP TABLE IF EXISTS public.lease_deposit_refund_sources CASCADE;
DROP TABLE IF EXISTS public.lease_deposit_refund_token_key CASCADE;
DROP TABLE IF EXISTS public.lease_move_out_statements CASCADE;
DROP TABLE IF EXISTS public.utility_fixed_schedules CASCADE;
DROP TABLE IF EXISTS public.utility_invoices CASCADE;
DROP TABLE IF EXISTS public.utility_payment_attempts CASCADE;
DROP TABLE IF EXISTS public.utility_payment_receipts CASCADE;

-- 5. the 74 functions the batch created.
-- Signatures from pg_get_function_identity_arguments, not transcribed.
DROP FUNCTION IF EXISTS public.apply_lease_deposit_payment(p_merchant_reference text, p_provider_transaction_id uuid, p_channel_id uuid, p_amount numeric, p_currency text, p_status text, p_receipt text, p_occurred_at timestamp with time zone) CASCADE;
DROP FUNCTION IF EXISTS public.apply_lease_deposit_refund_evidence(p_authorization_id uuid, p_event_id text, p_merchant_id uuid, p_transaction_id uuid, p_reference text, p_amount numeric, p_currency text, p_phone text, p_status text, p_receipt text, p_occurred_at timestamp with time zone, p_wallet_entry_id text) CASCADE;
DROP FUNCTION IF EXISTS public.apply_utility_payment(p_merchant_reference text, p_provider_transaction_id uuid, p_channel_id uuid, p_amount numeric, p_currency text, p_status text, p_receipt text, p_occurred_at timestamp with time zone) CASCADE;
DROP FUNCTION IF EXISTS public.authorize_lease_deposit_refund(p_actor_id uuid, p_statement_id uuid, p_authorization_token text) CASCADE;
DROP FUNCTION IF EXISTS public.bind_lease_deposit_payment(p_attempt_id uuid, p_provider_transaction_id uuid, p_merchant_reference text, p_channel_id uuid, p_amount numeric, p_currency text) CASCADE;
DROP FUNCTION IF EXISTS public.bind_utility_payment(p_attempt_id uuid, p_provider_transaction_id uuid, p_merchant_reference text, p_channel_id uuid, p_amount numeric, p_currency text) CASCADE;
DROP FUNCTION IF EXISTS public.cancel_lease_deposit_refund_authorization(p_actor_id uuid, p_authorization_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.claim_due_lease_deposit_payment_polls(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.claim_due_utility_payment_polls(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.claim_lease_deposit_payment_poll(p_actor_id uuid, p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.claim_utility_payment_poll(p_actor_id uuid, p_invoice_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.confirm_lease_deposit_refund_recipient(p_actor_id uuid, p_statement_id uuid, p_recipient_token text) CASCADE;
DROP FUNCTION IF EXISTS public.decide_lease_move_out_settlement(p_actor_id uuid, p_statement_id uuid, p_action text, p_reason text) CASCADE;
DROP FUNCTION IF EXISTS public.fail_lease_deposit_payment_start(p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.fail_utility_payment_start(p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_admin_lease_deposit_refund_evidence(p_actor_id uuid, p_statement_id uuid, p_offset integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_lease_deposit_checkout(p_actor_id uuid, p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_lease_deposit_receipt(p_actor_id uuid, p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_lease_deposit_refund_evidence(p_actor_id uuid, p_side text, p_statement_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_lease_deposit_refund_readiness(p_actor_id uuid, p_side text, p_statement_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_lease_deposit_refund_sources(p_actor_id uuid, p_landlord_id uuid, p_offset integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_lease_deposits(p_actor_id uuid, p_side text, p_lease_id uuid, p_offset integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_lease_move_out_settlements(p_actor_id uuid, p_side text, p_lease_id uuid, p_offset integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_utility_checkout(p_actor_id uuid, p_invoice_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_utility_fixed_schedules(p_actor_id uuid, p_lease_id uuid, p_offset integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_utility_invoices(p_actor_id uuid, p_side text, p_limit integer, p_offset integer, p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_utility_receipt(p_actor_id uuid, p_invoice_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.guard_deposit_cross_receipt() CASCADE;
DROP FUNCTION IF EXISTS public.guard_deposit_cross_transaction() CASCADE;
DROP FUNCTION IF EXISTS public.guard_lease_deposit_ledger() CASCADE;
DROP FUNCTION IF EXISTS public.guard_lease_deposit_receipt() CASCADE;
DROP FUNCTION IF EXISTS public.guard_lease_deposit_refund_record() CASCADE;
DROP FUNCTION IF EXISTS public.guard_lease_deposit_refund_source() CASCADE;
DROP FUNCTION IF EXISTS public.guard_lease_move_out_statement() CASCADE;
DROP FUNCTION IF EXISTS public.guard_refund_cross_identity() CASCADE;
DROP FUNCTION IF EXISTS public.guard_utility_cross_receipt() CASCADE;
DROP FUNCTION IF EXISTS public.guard_utility_cross_transaction() CASCADE;
DROP FUNCTION IF EXISTS public.guard_utility_invoice() CASCADE;
DROP FUNCTION IF EXISTS public.guard_utility_payment_receipt() CASCADE;
DROP FUNCTION IF EXISTS public.guard_verified_lease_deposit() CASCADE;
DROP FUNCTION IF EXISTS public.guard_verified_utility_ledger() CASCADE;
DROP FUNCTION IF EXISTS public.issue_due_utility_invoices(p_limit integer) CASCADE;
DROP FUNCTION IF EXISTS public.issue_utility_invoice(p_actor_id uuid, p_lease_id uuid, p_category text, p_period date, p_due_on date, p_terms jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_attempt_payload(attempt lease_deposit_payment_attempts) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_channel(p_landlord_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_contract_active(tenancy leases) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_refund_context(p_statement_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_refund_evidence_payload(p_statement_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_refund_landlord_eligible(p_landlord_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_refund_mac(p_purpose text, p_data jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_refund_payment_matches(p_payment payments) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_refund_reference(p_authorization_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.lease_deposit_transaction_used(p_transaction_id uuid, p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.lease_has_legacy_deposit_payment(p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.lease_move_out_items(p_items jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.lease_move_out_payload(statement lease_move_out_statements) CASCADE;
DROP FUNCTION IF EXISTS public.lease_move_out_scope(p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.lease_move_out_text(p_value text) CASCADE;
DROP FUNCTION IF EXISTS public.lock_lease_deposit_refund(p_statement_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.mark_lease_deposit_poll(p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.notify_lease_deposit_refund_payment() CASCADE;
DROP FUNCTION IF EXISTS public.notify_lease_deposit_refund_progress() CASCADE;
DROP FUNCTION IF EXISTS public.notify_lease_move_out_progress() CASCADE;
DROP FUNCTION IF EXISTS public.prepare_lease_deposit_payment(p_actor_id uuid, p_lease_id uuid, p_expected_amount numeric, p_phone text) CASCADE;
DROP FUNCTION IF EXISTS public.prepare_utility_payment(p_actor_id uuid, p_invoice_id uuid, p_expected_amount numeric, p_phone text) CASCADE;
DROP FUNCTION IF EXISTS public.publish_lease_move_out_settlement(p_actor_id uuid, p_lease_id uuid, p_expected_held numeric, p_items jsonb, p_draft_scope text, p_note text, p_previous_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.require_lease_deposit_refund_admin(p_actor_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.review_lease_deposit_refund_source(p_actor_id uuid, p_landlord_id uuid, p_merchant_id uuid, p_action text, p_expected_source_id uuid, p_verification_reference text) CASCADE;
DROP FUNCTION IF EXISTS public.save_utility_fixed_schedule(p_actor_id uuid, p_lease_id uuid, p_category text, p_amount numeric, p_due_day integer) CASCADE;
DROP FUNCTION IF EXISTS public.stop_utility_fixed_schedule(p_actor_id uuid, p_schedule_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.utility_attempt_payload(attempt utility_payment_attempts) CASCADE;
DROP FUNCTION IF EXISTS public.utility_lease_scope(p_lease_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.utility_transaction_used(p_transaction_id uuid, p_attempt_id uuid) CASCADE;
DROP FUNCTION IF EXISTS public.void_utility_invoice(p_actor_id uuid, p_invoice_id uuid) CASCADE;
