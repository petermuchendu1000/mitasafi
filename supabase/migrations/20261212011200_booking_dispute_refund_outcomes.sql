-- Record an approval, then an externally confirmed refund for an existing
-- booking dispute. The original collected payment and ledger remain intact.
ALTER TABLE public.booking_disputes ADD COLUMN IF NOT EXISTS refund_confirmed_at timestamptz
  CHECK (refund_confirmed_at IS NULL OR (refund_status IS NOT DISTINCT FROM 'processed' AND isfinite(refund_confirmed_at)));

GRANT SELECT (refund_confirmed_at) ON public.booking_disputes TO authenticated;

CREATE TABLE IF NOT EXISTS public.booking_dispute_refund_outcomes (
  dispute_id uuid PRIMARY KEY REFERENCES public.booking_disputes(id) ON DELETE RESTRICT,
  booking_payment_id uuid NOT NULL REFERENCES public.booking_payments(id) ON DELETE RESTRICT,
  amount numeric(10,2) NOT NULL CHECK (amount > 0 AND amount::text NOT IN ('NaN','Infinity','-Infinity')),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL CHECK (isfinite(approved_at)),
  approval_case_version timestamptz NOT NULL CHECK (isfinite(approval_case_version)),
  original_receipt text NOT NULL CHECK (public.landlord_rent_receipt(original_receipt) IS NOT DISTINCT FROM original_receipt),
  destination_last_four text NOT NULL CHECK (destination_last_four COLLATE "C" ~ '^[0-9]{4}$'),
  confirmed_by uuid,
  confirmed_at timestamptz,
  recorded_at timestamptz,
  proof_reference text UNIQUE,
  confirmation_case_version timestamptz,
  CHECK (
    (confirmed_by IS NULL AND confirmed_at IS NULL AND recorded_at IS NULL
      AND proof_reference IS NULL AND confirmation_case_version IS NULL)
    OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND recorded_at IS NOT NULL
      AND proof_reference IS NOT NULL AND confirmation_case_version IS NOT NULL
      AND isfinite(recorded_at) AND isfinite(confirmation_case_version)
      AND confirmed_at BETWEEN date_trunc('minute', approved_at) AND recorded_at
      AND public.landlord_rent_receipt(proof_reference) IS NOT DISTINCT FROM proof_reference
      AND proof_reference <> original_receipt)
  )
);

COMMENT ON TABLE public.booking_dispute_refund_outcomes IS
  'Private provenance of a booking-dispute approval and independently checked external M-Pesa evidence. This record does not dispatch money or rewrite the original collection.';

ALTER TABLE public.booking_dispute_refund_outcomes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_dispute_refund_outcomes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.booking_dispute_refund_outcomes TO service_role;

CREATE OR REPLACE FUNCTION public.record_booking_dispute_refund_outcome(
  p_dispute_id uuid,
  p_admin_id uuid,
  p_expected_updated_at timestamptz,
  p_action text,
  p_amount numeric,
  p_reference text,
  p_original_receipt text,
  p_destination_last_four text,
  p_confirmed_at timestamptz
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  booking public.bookings%ROWTYPE;
  dispute public.booking_disputes%ROWTYPE;
  source_payment public.booking_payments%ROWTYPE;
  decision public.booking_dispute_refund_outcomes%ROWTYPE;
  target_booking_id uuid;
  provider_user_id uuid;
  next_status text;
  now_at timestamptz;
  source_receipt text;
  destination text;
  proof_code text := public.landlord_rent_receipt(p_reference);
  original_code text := public.landlord_rent_receipt(p_original_receipt);
  last_four text := btrim(p_destination_last_four);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE)
    OR NOT public.admin_audit_live_profile(p_admin_id) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_expected_updated_at IS NULL OR NOT isfinite(p_expected_updated_at)
    OR p_action IS NULL OR p_action NOT IN ('approve', 'confirm') THEN
    RAISE EXCEPTION 'Choose a valid booking refund action and case version.' USING ERRCODE = '22023';
  END IF;

  IF p_action = 'confirm' AND (
    p_amount IS NULL OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_amount <= 0
    OR p_amount >= 100000000 OR p_amount <> round(p_amount, 2)
    OR proof_code IS NULL OR original_code IS NULL
    OR last_four IS NULL OR last_four COLLATE "C" !~ '^[0-9]{4}$'
    OR p_confirmed_at IS NULL OR NOT isfinite(p_confirmed_at)
  ) THEN
    RAISE EXCEPTION 'Provide a valid refund amount, receipts, destination and confirmation time.' USING ERRCODE = '22023';
  END IF;

  IF p_action = 'approve' AND (p_amount IS NOT NULL OR p_reference IS NOT NULL OR p_original_receipt IS NOT NULL
    OR p_destination_last_four IS NOT NULL OR p_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Approval uses the amount already recorded for this referral.' USING ERRCODE = '22023';
  END IF;

  SELECT booking_id INTO target_booking_id FROM public.booking_disputes WHERE id = p_dispute_id;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;
  SELECT * INTO booking FROM public.bookings WHERE id = target_booking_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;
  SELECT * INTO dispute FROM public.booking_disputes
  WHERE id = p_dispute_id AND booking_id = target_booking_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;

  PERFORM 1 FROM public.user_roles
  WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND OR NOT public.admin_audit_live_profile(p_admin_id) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO decision FROM public.booking_dispute_refund_outcomes WHERE dispute_id = p_dispute_id;
  IF p_action = 'approve' AND dispute.refund_status = 'approved'
    AND decision.approved_by = p_admin_id AND decision.approval_case_version = p_expected_updated_at THEN
    RETURN 'approved';
  END IF;
  IF p_action = 'confirm' AND dispute.refund_status = 'processed' AND decision.confirmed_by = p_admin_id
    AND decision.confirmation_case_version = p_expected_updated_at
    AND decision.amount = p_amount AND decision.proof_reference = proof_code
    AND decision.original_receipt = original_code AND decision.destination_last_four = last_four
    AND decision.confirmed_at = p_confirmed_at THEN
    RETURN 'processed';
  END IF;

  IF dispute.status IS DISTINCT FROM 'investigating' OR booking.status IS DISTINCT FROM 'disputed'
    OR dispute.updated_at IS DISTINCT FROM p_expected_updated_at
    OR (p_action = 'approve' AND dispute.refund_status IS DISTINCT FROM 'pending')
    OR (p_action = 'confirm' AND dispute.refund_status IS DISTINCT FROM 'approved') THEN
    RETURN 'conflict';
  END IF;

  IF dispute.refund_payment_id IS NULL OR dispute.refund_amount IS NULL OR dispute.refund_amount <= 0
    OR dispute.refund_amount::text IN ('NaN','Infinity','-Infinity')
    OR NULLIF(btrim(dispute.refund_review_reason), '') IS NULL
    OR (p_action = 'confirm' AND decision.dispute_id IS NULL) THEN
    RETURN 'legacy_review_required';
  END IF;
  IF p_action = 'approve' AND NOT EXISTS (
    SELECT 1 FROM public.audit_log AS event
    WHERE event.entity_id = p_dispute_id AND event.entity_type = 'booking_dispute'
      AND event.action = 'booking_dispute_refund_referred' AND event.details->>'booking_id' = target_booking_id::text
      AND event.details->>'currency' = 'KES' AND event.details->'amount' = to_jsonb(dispute.refund_amount)
  ) THEN
    RETURN 'legacy_review_required';
  END IF;
  IF (p_action = 'approve' AND decision.dispute_id IS NOT NULL)
    OR (p_action = 'confirm' AND (decision.confirmed_at IS NOT NULL
      OR decision.booking_payment_id IS DISTINCT FROM dispute.refund_payment_id
      OR decision.amount IS DISTINCT FROM dispute.refund_amount)) THEN
    RETURN 'conflict';
  END IF;

  -- A payment worker can lock payments before it locks the booking.
  -- Return to the review queue if that worker still holds a payment lock.
  BEGIN
    PERFORM 1 FROM public.booking_payments AS payment WHERE payment.booking_id = target_booking_id
    ORDER BY payment.id FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RETURN 'payment_review_required';
  END;

  IF booking.payment_status IS DISTINCT FROM 'paid' OR booking.currency IS DISTINCT FROM 'KES'
    OR EXISTS (SELECT 1 FROM public.booking_payments AS payment WHERE payment.booking_id = target_booking_id
      AND (payment.status IN ('pending', 'processing', 'refunded') OR payment.needs_reconciliation IS TRUE))
    OR (SELECT count(*) FROM public.booking_payments AS payment
      WHERE payment.booking_id = target_booking_id AND payment.status = 'completed') <> 1 THEN
    RETURN 'payment_review_required';
  END IF;

  SELECT * INTO source_payment FROM public.booking_payments
  WHERE id = dispute.refund_payment_id AND booking_id = target_booking_id AND status = 'completed'
    AND payment_method = 'mpesa' AND currency = 'KES' AND amount > 0
    AND amount::text NOT IN ('NaN','Infinity','-Infinity')
    AND payer_id = booking.customer_id AND provider_id = booking.provider_id
    AND confirmed_at IS NOT NULL AND amount_mismatch IS NOT TRUE
    AND settlement_verified_by IN ('authoritative_query', 'manual_reconciliation');
  IF NOT FOUND THEN RETURN 'payment_review_required'; END IF;
  source_receipt := public.landlord_rent_receipt(source_payment.mpesa_receipt_number);
  destination := right(public.provider_payout_canonical_phone(source_payment.mpesa_phone), 4);
  IF source_receipt IS NULL OR destination IS NULL
    OR EXISTS (SELECT 1 FROM public.booking_disputes AS other
      WHERE other.booking_id = target_booking_id AND other.id <> p_dispute_id AND other.refund_status <> 'rejected'
        AND COALESCE(other.refund_amount, 0) <= 0)
    OR (SELECT COALESCE(sum(other.refund_amount), 0) FROM public.booking_disputes AS other
      WHERE other.booking_id = target_booking_id AND other.refund_status IS DISTINCT FROM 'rejected') > source_payment.amount
  THEN RETURN 'payment_review_required'; END IF;

  now_at := clock_timestamp();
  IF p_action = 'approve' THEN
    INSERT INTO public.booking_dispute_refund_outcomes
      (dispute_id, booking_payment_id, amount, approved_by, approved_at, approval_case_version, original_receipt, destination_last_four)
    VALUES (p_dispute_id, source_payment.id, dispute.refund_amount, p_admin_id, now_at,
      p_expected_updated_at, source_receipt, destination);
    next_status := 'approved';
  ELSE
    IF p_amount <> decision.amount THEN RETURN 'amount_mismatch'; END IF;
    IF source_receipt <> decision.original_receipt OR destination <> decision.destination_last_four THEN
      RETURN 'payment_review_required';
    END IF;
    IF original_code <> source_receipt OR last_four <> destination OR proof_code = source_receipt
      OR p_confirmed_at NOT BETWEEN date_trunc('minute', decision.approved_at) AND now_at THEN
      RETURN 'proof_mismatch';
    END IF;

    -- Use the receipt namespaces already used by the collection and payout rails.
    IF NOT pg_try_advisory_xact_lock(84322, hashtext(proof_code))
      OR NOT pg_try_advisory_xact_lock(hashtextextended(proof_code, 262121049)) THEN
      RETURN 'payment_review_required';
    END IF;
    IF EXISTS (SELECT 1 FROM public.booking_dispute_refund_outcomes WHERE proof_reference = proof_code)
      OR EXISTS (SELECT 1 FROM public.booking_payments
        WHERE mpesa_receipt_number IS NOT NULL AND upper(btrim(mpesa_receipt_number)) = proof_code)
      OR EXISTS (SELECT 1 FROM public.provider_payouts
        WHERE mpesa_receipt_number IS NOT NULL AND upper(btrim(mpesa_receipt_number)) = proof_code)
      OR EXISTS (SELECT 1 FROM public.provider_payout_review_evidence WHERE evidence_reference = proof_code)
      OR EXISTS (SELECT 1 FROM public.provider_payout_dispatches WHERE receipt = proof_code)
      OR EXISTS (SELECT 1 FROM public.payments WHERE public.landlord_rent_receipt(mpesa_receipt) = proof_code
        OR (payment_method IN ('mpesa', 'm-pesa') AND public.landlord_rent_receipt(reference_number) = proof_code))
      OR EXISTS (SELECT 1 FROM public.tenant_rent_receipts WHERE receipt = proof_code)
      OR EXISTS (SELECT 1 FROM public.utility_payment_receipts WHERE receipt = proof_code)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE receipt = proof_code)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE receipt = proof_code)
    THEN RETURN 'reference_in_use'; END IF;

    UPDATE public.booking_dispute_refund_outcomes
    SET confirmed_by = p_admin_id, confirmed_at = p_confirmed_at, recorded_at = now_at,
      proof_reference = proof_code, confirmation_case_version = p_expected_updated_at
    WHERE dispute_id = p_dispute_id;
    next_status := 'processed';
  END IF;

  UPDATE public.booking_disputes
  SET refund_status = next_status, refund_confirmed_at = CASE WHEN next_status = 'processed' THEN p_confirmed_at END
  WHERE id = p_dispute_id;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details)
  VALUES (p_admin_id, 'admin', 'booking_dispute_refund_' || next_status, 'booking_dispute', p_dispute_id,
    jsonb_build_object('previous_refund_status', dispute.refund_status, 'new_refund_status', next_status,
      'booking_id', target_booking_id, 'currency', 'KES', 'amount', dispute.refund_amount));

  SELECT user_id INTO provider_user_id FROM public.service_providers WHERE id = booking.provider_id;
  WITH recipients AS (
    SELECT profile.id, profile.id = booking.customer_id AS is_customer
    FROM public.profiles AS profile
    WHERE profile.id IN (booking.customer_id, provider_user_id) AND profile.metadata->>'erased_at' IS NULL
    ORDER BY profile.id FOR SHARE
  )
  INSERT INTO public.notifications
    (user_id, user_role, type, title, message, booking_id, action_url, in_app, email, sms, metadata)
  SELECT id, CASE WHEN is_customer THEN 'customer' ELSE 'provider' END, 'system', 'Refund review updated',
    CASE WHEN next_status = 'approved' THEN 'The refund was approved and is awaiting payment confirmation.'
      ELSE 'The booking refund payment was confirmed.' END,
    target_booking_id,
    CASE WHEN is_customer THEN '/dashboard/bookings/' || target_booking_id::text || '/dispute'
      ELSE '/dashboard/provider/jobs/' || target_booking_id::text END,
    true, false, false, jsonb_build_object('event', 'booking_dispute_status_updated', 'refund_review', next_status)
  FROM recipients;

  RETURN next_status;
END
$$;

REVOKE ALL ON FUNCTION public.record_booking_dispute_refund_outcome(uuid,uuid,timestamptz,text,numeric,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_booking_dispute_refund_outcome(uuid,uuid,timestamptz,text,numeric,text,text,text,timestamptz)
  TO service_role;

-- Keep the central audit's existing actor, subject and amount visibility rules.
CREATE OR REPLACE FUNCTION public.list_admin_audit_events(
  p_admin_id uuid,
  p_family text DEFAULT 'all',
  p_action text DEFAULT NULL,
  p_reference_id uuid DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL,
  p_from timestamptz DEFAULT NULL,
  p_until timestamptz DEFAULT NULL,
  p_before_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 26
) RETURNS TABLE (
  id uuid,
  occurred_at timestamptz,
  family text,
  action text,
  subject_type text,
  subject_id uuid,
  actor_role text,
  actor_id uuid,
  previous_status text,
  new_status text,
  amount numeric,
  currency text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET timezone = 'UTC'
SET plan_cache_mode = 'force_custom_plan'
AS $$
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles AS role
    WHERE role.user_id = p_admin_id AND role.role = 'admin' AND role.is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101
    OR p_family IS NULL OR NOT (p_family = ANY(ARRAY['all', 'accounts', 'providers', 'catalog',
      'disputes', 'payments', 'payouts', 'verification', 'reviews', 'other']))
    OR (p_action IS NOT NULL AND (length(p_action) > 90 OR p_action !~ '^[a-z][a-z0-9_]*$'))
    OR (p_before_at IS NULL) <> (p_before_id IS NULL)
    OR (p_before_at IS NOT NULL AND NOT isfinite(p_before_at))
    OR (p_from IS NOT NULL AND NOT isfinite(p_from))
    OR (p_until IS NOT NULL AND NOT isfinite(p_until))
    OR (p_from IS NOT NULL AND p_until IS NOT NULL AND p_until <= p_from) THEN
    RAISE EXCEPTION 'Invalid audit filters.' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH action_types (event_family, event_action, source_type) AS (
    VALUES
      ('accounts', 'account_erased', 'profiles'),
      ('accounts', 'admin_role_granted', 'user_roles'),
      ('accounts', 'admin_role_revoked', 'user_roles'),
      ('providers', 'provider_account_suspended', 'provider'),
      ('providers', 'provider_account_reactivated', 'provider'),
      ('verification', 'provider_verification_approved', 'provider_verification'),
      ('verification', 'provider_verification_rejected', 'provider_verification'),
      ('catalog', 'service_catalog_created', 'service_categories'),
      ('catalog', 'service_catalog_created', 'service_subcategories'),
      ('catalog', 'service_catalog_created', 'services'),
      ('catalog', 'service_catalog_updated', 'service_categories'),
      ('catalog', 'service_catalog_updated', 'service_subcategories'),
      ('catalog', 'service_catalog_updated', 'services'),
      ('disputes', 'booking_dispute_investigating', 'booking_dispute'),
      ('disputes', 'booking_dispute_resolved', 'booking_dispute'),
      ('disputes', 'booking_dispute_closed', 'booking_dispute'),
      ('disputes', 'booking_dispute_refund_referred', 'booking_dispute'),
      ('disputes', 'booking_dispute_refund_declined', 'booking_dispute'),
      ('disputes', 'booking_dispute_refund_approved', 'booking_dispute'),
      ('disputes', 'booking_dispute_refund_processed', 'booking_dispute'),
      ('payments', 'booking_payment_reconciliation_record_settlement', 'booking_payment'),
      ('payments', 'booking_payment_reconciliation_attach_receipt', 'booking_payment'),
      ('payments', 'booking_payment_reconciliation_sync_booking', 'booking_payment'),
      ('payments', 'booking_payment_reconciliation_dismiss_no_charge', 'booking_payment'),
      ('payments', 'booking_payment_reconciliation_flag_for_review', 'booking_payment'),
      ('payments', 'booking_payment_reconciliation_add_note', 'booking_payment'),
      ('payouts', 'provider_payout_review_record_paid', 'provider_payout'),
      ('payouts', 'provider_payout_review_record_no_transfer', 'provider_payout'),
      ('payouts', 'provider_payout_review_add_note', 'provider_payout'),
      ('payouts', 'provider_payout_review_flag_for_review', 'provider_payout'),
      ('payouts', 'provider_payout_review_clear_flag', 'provider_payout')
  ), audit_events AS (
    SELECT event.id AS event_id, event.created_at AS event_at,
      COALESCE(event_type.event_family, 'other') AS event_family,
      COALESCE(event_type.event_action, 'other_event') AS event_action,
      COALESCE(event_type.source_type, 'unknown') AS record_type,
      CASE WHEN visibility.visible THEN event.entity_id END AS record_id,
      CASE WHEN event_type.event_family IS NOT NULL AND event.user_role IN ('admin', 'system')
        THEN event.user_role END AS operator_role,
      CASE WHEN event_type.event_family IS NOT NULL AND event.user_role = 'admin'
        AND public.admin_audit_visible_operator(event.user_id) THEN event.user_id END AS operator_id,
      CASE WHEN visibility.visible THEN
        CASE event_type.event_family
          WHEN 'providers' THEN event.details->>'previous_status'
          WHEN 'verification' THEN 'pending'
          WHEN 'disputes' THEN CASE WHEN event_type.event_action IN (
            'booking_dispute_refund_referred', 'booking_dispute_refund_declined',
            'booking_dispute_refund_approved', 'booking_dispute_refund_processed')
            THEN event.details->>'previous_refund_status' ELSE event.details->>'previous_status' END
          WHEN 'payments' THEN event.details->>'previous_payment_status'
          WHEN 'payouts' THEN event.details->>'previous_status'
        END
      END AS state_before,
      CASE WHEN visibility.visible THEN
        CASE event_type.event_family
          WHEN 'providers' THEN CASE event_type.event_action WHEN 'provider_account_suspended' THEN 'suspended' ELSE 'active' END
          WHEN 'verification' THEN CASE event_type.event_action WHEN 'provider_verification_approved' THEN 'approved' ELSE 'rejected' END
          WHEN 'disputes' THEN CASE event_type.event_action
            WHEN 'booking_dispute_investigating' THEN 'investigating'
            WHEN 'booking_dispute_resolved' THEN 'resolved'
            WHEN 'booking_dispute_closed' THEN 'closed'
            WHEN 'booking_dispute_refund_referred' THEN 'pending'
            WHEN 'booking_dispute_refund_declined' THEN 'rejected'
            WHEN 'booking_dispute_refund_approved' THEN 'approved'
            WHEN 'booking_dispute_refund_processed' THEN 'processed' END
          WHEN 'payments' THEN CASE WHEN event_type.event_action = 'booking_payment_reconciliation_record_settlement'
            THEN 'completed' END
          WHEN 'payouts' THEN CASE event_type.event_action
            WHEN 'provider_payout_review_record_paid' THEN 'completed'
            WHEN 'provider_payout_review_record_no_transfer' THEN 'failed' END
        END
      END AS state_after,
      CASE WHEN visibility.visible AND event_type.event_action IN (
          'booking_dispute_refund_referred', 'booking_dispute_refund_declined',
          'booking_dispute_refund_approved', 'booking_dispute_refund_processed',
          'booking_payment_reconciliation_record_settlement', 'booking_payment_reconciliation_attach_receipt',
          'provider_payout_review_record_paid', 'provider_payout_review_record_no_transfer')
        AND event.details->>'currency' = 'KES' AND jsonb_typeof(event.details->'amount') = 'number'
        THEN (event.details->>'amount')::numeric END AS event_amount
    FROM public.audit_log AS event
    LEFT JOIN action_types AS event_type
      ON event_type.event_action = event.action AND event_type.source_type = event.entity_type
    CROSS JOIN LATERAL (SELECT CASE event_type.source_type
      WHEN 'user_roles' THEN EXISTS (
        SELECT 1 FROM public.user_roles AS role WHERE role.id = event.entity_id
          AND role.role = 'admin' AND public.admin_audit_live_profile(role.user_id))
      WHEN 'provider' THEN EXISTS (
        SELECT 1 FROM public.service_providers AS provider WHERE provider.id = event.entity_id
          AND public.admin_audit_live_profile(provider.user_id))
      WHEN 'provider_verification' THEN EXISTS (
        SELECT 1 FROM public.service_providers AS provider WHERE provider.id = event.entity_id
          AND public.admin_audit_live_profile(provider.user_id))
      WHEN 'booking_dispute' THEN EXISTS (
        SELECT 1 FROM public.booking_disputes AS dispute
        JOIN public.bookings AS booking ON booking.id = dispute.booking_id
        JOIN public.service_providers AS provider ON provider.id = booking.provider_id
        WHERE dispute.id = event.entity_id AND public.admin_audit_live_profile(booking.customer_id)
          AND public.admin_audit_live_profile(provider.user_id)
          AND (dispute.reported_by IS NULL OR public.admin_audit_live_profile(dispute.reported_by)))
      WHEN 'booking_payment' THEN EXISTS (
        SELECT 1 FROM public.booking_payments AS payment
        JOIN public.bookings AS booking ON booking.id = payment.booking_id AND booking.provider_id = payment.provider_id
        JOIN public.service_providers AS provider ON provider.id = payment.provider_id
        WHERE payment.id = event.entity_id AND public.admin_audit_live_profile(payment.payer_id)
          AND public.admin_audit_live_profile(booking.customer_id) AND public.admin_audit_live_profile(provider.user_id))
      WHEN 'provider_payout' THEN EXISTS (
        SELECT 1 FROM public.provider_payouts AS payout
        JOIN public.service_providers AS provider ON provider.id = payout.provider_id
        WHERE payout.id = event.entity_id AND public.admin_audit_live_profile(provider.user_id))
      WHEN 'service_categories' THEN EXISTS (SELECT 1 FROM public.service_categories AS category WHERE category.id = event.entity_id)
      WHEN 'service_subcategories' THEN EXISTS (SELECT 1 FROM public.service_subcategories AS subcategory WHERE subcategory.id = event.entity_id)
      WHEN 'services' THEN EXISTS (SELECT 1 FROM public.services AS service WHERE service.id = event.entity_id)
      ELSE false
    END AS visible) AS visibility
    WHERE p_family <> 'reviews'
      AND event.created_at IS NOT NULL AND isfinite(event.created_at)
      AND (p_from IS NULL OR event.created_at >= p_from) AND (p_until IS NULL OR event.created_at < p_until)
      AND (p_before_at IS NULL OR (event.created_at, event.id) < (p_before_at, p_before_id))
      AND (p_family = 'all' OR p_family = COALESCE(event_type.event_family, 'other'))
      AND (p_action IS NULL OR p_action = 'other_event' OR event.action = p_action)
      AND (p_action IS NULL OR p_action = COALESCE(event_type.event_action, 'other_event'))
      AND (p_reference_id IS NULL OR event.id = p_reference_id OR (event.entity_id = p_reference_id AND visibility.visible))
      AND (p_actor_id IS NULL OR (event_type.event_family IS NOT NULL AND event.user_role = 'admin'
        AND event.user_id = p_actor_id AND public.admin_audit_visible_operator(event.user_id)))
    ORDER BY event.created_at DESC, event.id DESC
    LIMIT p_limit
  ), verification_groups AS (
    -- One event per retained submission decision. Documents from the same
    -- operation share reviewed_at, and no private document ID or URL is returned.
    SELECT key.event_id, document.provider_id, document.reviewed_at, document.status,
      CASE WHEN count(DISTINCT document.reviewed_by) = 1 THEN min(document.reviewed_by::text)::uuid END AS reviewer_id
    FROM public.provider_documents AS document
    JOIN public.service_providers AS provider ON provider.id = document.provider_id
    CROSS JOIN LATERAL (SELECT md5('mitasafi:audit:verification:' || document.provider_id::text || ':' ||
      extract(epoch FROM document.reviewed_at)::text || ':' || document.status)::uuid AS event_id) AS key
    WHERE p_family IN ('all', 'verification')
      AND document.status IN ('approved', 'rejected')
      AND (p_action IS NULL OR p_action = 'provider_verification_' || document.status)
      AND document.reviewed_at IS NOT NULL AND isfinite(document.reviewed_at)
      AND (p_from IS NULL OR document.reviewed_at >= p_from) AND (p_until IS NULL OR document.reviewed_at < p_until)
      AND (p_before_at IS NULL OR document.reviewed_at <= p_before_at)
      AND (p_before_at IS NULL OR (document.reviewed_at, key.event_id) < (p_before_at, p_before_id))
      AND (p_reference_id IS NULL OR document.provider_id = p_reference_id OR key.event_id = p_reference_id)
      AND public.admin_audit_live_profile(provider.user_id)
      AND NOT EXISTS (SELECT 1 FROM public.audit_log AS captured
        WHERE captured.entity_id = document.provider_id AND captured.created_at = document.reviewed_at
          AND captured.entity_type = 'provider_verification' AND captured.action = 'provider_verification_' || document.status)
    GROUP BY document.reviewed_at, document.provider_id, document.status, key.event_id
    HAVING p_actor_id IS NULL OR (count(DISTINCT document.reviewed_by) = 1
      AND min(document.reviewed_by::text)::uuid = p_actor_id AND public.admin_audit_visible_operator(p_actor_id))
    -- The time-ordered index can stop at a page of decisions. Keep ties so the
    -- UUID tiebreaker below can still order an entire timestamp consistently.
    ORDER BY document.reviewed_at DESC
    FETCH FIRST p_limit ROWS WITH TIES
  ), verification_events AS (
    SELECT decision.event_id, decision.reviewed_at AS event_at, 'verification'::text AS event_family,
      'provider_verification_' || decision.status AS event_action,
      'provider_verification'::text AS record_type, decision.provider_id AS record_id,
      CASE WHEN public.admin_audit_visible_operator(decision.reviewer_id) THEN 'admin' END AS operator_role,
      CASE WHEN public.admin_audit_visible_operator(decision.reviewer_id) THEN decision.reviewer_id END AS operator_id,
      'pending'::text AS state_before, decision.status AS state_after, NULL::numeric AS event_amount
    FROM verification_groups AS decision
    ORDER BY decision.reviewed_at DESC, decision.event_id DESC
    LIMIT p_limit
  ), review_log AS (
    SELECT report.id AS report_id, report.review_id, report.decided_at AS event_at,
      report.decided_by AS operator_id, 'pending'::text AS state_before,
      CASE WHEN report.status = 'restored' THEN 'hidden' ELSE report.status END AS state_after
    FROM public.review_reports AS report
    WHERE p_family IN ('all', 'reviews') AND report.status IN ('kept', 'hidden', 'warned', 'restored')
      AND report.decided_at IS NOT NULL
      AND (p_from IS NULL OR report.decided_at >= p_from) AND (p_until IS NULL OR report.decided_at < p_until)
      AND (p_before_at IS NULL OR report.decided_at <= p_before_at)
    UNION ALL
    SELECT report.id, report.review_id, report.restored_at, report.restored_by, 'hidden', 'restored'
    FROM public.review_reports AS report
    WHERE p_family IN ('all', 'reviews') AND report.status = 'restored' AND report.restored_at IS NOT NULL
      AND (p_from IS NULL OR report.restored_at >= p_from) AND (p_until IS NULL OR report.restored_at < p_until)
      AND (p_before_at IS NULL OR report.restored_at <= p_before_at)
  ), review_events AS (
    SELECT key.event_id, decision.event_at, 'reviews'::text AS event_family,
      'review_report_' || decision.state_after AS event_action, 'review_report'::text AS record_type,
      decision.report_id AS record_id,
      CASE WHEN public.admin_audit_visible_operator(decision.operator_id) THEN 'admin' END AS operator_role,
      CASE WHEN public.admin_audit_visible_operator(decision.operator_id) THEN decision.operator_id END AS operator_id,
      decision.state_before, decision.state_after, NULL::numeric AS event_amount
    FROM review_log AS decision
    JOIN public.reviews AS review ON review.id = decision.review_id
    JOIN public.service_providers AS provider ON provider.id = review.provider_id
    CROSS JOIN LATERAL (SELECT md5('mitasafi:audit:review:' || decision.report_id::text || ':' ||
      decision.state_after)::uuid AS event_id) AS key
    WHERE isfinite(decision.event_at)
      AND public.admin_audit_live_profile(review.reviewer_id) AND public.admin_audit_live_profile(provider.user_id)
      AND (p_action IS NULL OR p_action = 'review_report_' || decision.state_after)
      AND (p_before_at IS NULL OR (decision.event_at, key.event_id) < (p_before_at, p_before_id))
      AND (p_reference_id IS NULL OR decision.report_id = p_reference_id OR key.event_id = p_reference_id)
      AND (p_actor_id IS NULL OR (decision.operator_id = p_actor_id AND public.admin_audit_visible_operator(decision.operator_id)))
    ORDER BY decision.event_at DESC, key.event_id DESC
    LIMIT p_limit
  ), timeline AS (
    SELECT * FROM audit_events
    UNION ALL SELECT * FROM verification_events
    UNION ALL SELECT * FROM review_events
  )
  SELECT timeline.event_id, timeline.event_at, timeline.event_family, timeline.event_action,
    timeline.record_type, timeline.record_id, timeline.operator_role, timeline.operator_id,
    CASE WHEN timeline.state_before = ANY(ARRAY['active', 'suspended', 'pending', 'processing', 'completed',
      'failed', 'cancelled', 'refunded', 'none', 'open', 'investigating', 'resolved', 'closed',
      'approved', 'rejected', 'hidden']) THEN timeline.state_before END,
    timeline.state_after,
    CASE WHEN timeline.event_amount > 0 AND timeline.event_amount <= 999999999999.99
      AND round(timeline.event_amount, 2) = timeline.event_amount THEN timeline.event_amount END,
    CASE WHEN timeline.event_amount > 0 AND timeline.event_amount <= 999999999999.99
      AND round(timeline.event_amount, 2) = timeline.event_amount THEN 'KES'::text END
  FROM timeline
  ORDER BY timeline.event_at DESC, timeline.event_id DESC
  LIMIT p_limit;
END;
$$;
