-- A read-only, deliberately narrow projection of retained audit records.
CREATE INDEX IF NOT EXISTS admin_audit_log_recent
  ON public.audit_log (created_at DESC, id DESC) WHERE created_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS admin_audit_log_record
  ON public.audit_log (entity_id, created_at DESC, id DESC) WHERE created_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS admin_audit_verification_document_decisions
  ON public.provider_documents (reviewed_at DESC, provider_id, status) INCLUDE (reviewed_by)
  WHERE reviewed_at IS NOT NULL AND status IN ('approved', 'rejected');
CREATE INDEX IF NOT EXISTS admin_audit_review_decisions
  ON public.review_reports (decided_at DESC) WHERE decided_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS admin_audit_review_restorations
  ON public.review_reports (restored_at DESC) WHERE restored_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.admin_audit_live_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles AS profile
    WHERE profile.id = p_profile_id AND profile.metadata->>'erased_at' IS NULL
      AND COALESCE(profile.email NOT LIKE '%@erased.invalid', true)
  );
$$;

REVOKE ALL ON FUNCTION public.admin_audit_live_profile(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_audit_visible_operator(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT public.admin_audit_live_profile(p_profile_id) AND EXISTS (
    SELECT 1 FROM public.user_roles AS role
    WHERE role.user_id = p_profile_id AND role.role = 'admin'
  );
$$;

REVOKE ALL ON FUNCTION public.admin_audit_visible_operator(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Future verification decisions remain in the audit trail when documents
-- are replaced. The review RPC stamps the decision and documents together.
CREATE OR REPLACE FUNCTION public.record_admin_verification_audit_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  reviewer uuid;
BEGIN
  SELECT min(document.reviewed_by::text)::uuid INTO reviewer
  FROM public.provider_documents AS document
  WHERE document.provider_id = NEW.provider_id AND document.status = NEW.status
    AND document.reviewed_at = NEW.updated_at
  HAVING count(DISTINCT document.reviewed_by) = 1;

  IF NOT public.admin_audit_visible_operator(reviewer) THEN reviewer := NULL; END IF;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, created_at)
  VALUES (reviewer, CASE WHEN reviewer IS NOT NULL THEN 'admin' END,
    'provider_verification_' || NEW.status, 'provider_verification', NEW.provider_id, NEW.updated_at);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_admin_verification_audit_event()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS record_admin_verification_audit_event ON public.provider_verification_reviews;
CREATE TRIGGER record_admin_verification_audit_event
  AFTER UPDATE OF status ON public.provider_verification_reviews
  FOR EACH ROW WHEN (OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected'))
  EXECUTE FUNCTION public.record_admin_verification_audit_event();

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
          WHEN 'disputes' THEN CASE WHEN event_type.event_action IN ('booking_dispute_refund_referred', 'booking_dispute_refund_declined')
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
            WHEN 'booking_dispute_refund_declined' THEN 'rejected' END
          WHEN 'payments' THEN CASE WHEN event_type.event_action = 'booking_payment_reconciliation_record_settlement'
            THEN 'completed' END
          WHEN 'payouts' THEN CASE event_type.event_action
            WHEN 'provider_payout_review_record_paid' THEN 'completed'
            WHEN 'provider_payout_review_record_no_transfer' THEN 'failed' END
        END
      END AS state_after,
      CASE WHEN visibility.visible AND event_type.event_action IN (
          'booking_dispute_refund_referred', 'booking_dispute_refund_declined',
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

REVOKE ALL ON FUNCTION public.list_admin_audit_events(uuid, text, text, uuid, uuid, timestamptz,
  timestamptz, timestamptz, uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_admin_audit_events(uuid, text, text, uuid, uuid, timestamptz,
  timestamptz, timestamptz, uuid, integer) TO service_role;

COMMENT ON FUNCTION public.list_admin_audit_events(uuid, text, text, uuid, uuid, timestamptz,
  timestamptz, timestamptz, uuid, integer) IS
  'Admin-only typed audit timeline. Filters IDs only after applying visibility. Retained moderation and verification decisions are derived from case records.';
