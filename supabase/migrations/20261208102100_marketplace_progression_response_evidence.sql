-- A quote record can be saved before the booking is updated to quote_sent.
-- Separate an evidenced provider response from a saved quote, and use only
-- provider-side timestamps for response-time percentiles.
CREATE OR REPLACE FUNCTION public.get_admin_marketplace_progression(
  p_admin_id uuid, p_start date, p_end date
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = '' SET plan_cache_mode = 'force_custom_plan'
AS $$
DECLARE
  observed_at timestamptz := statement_timestamp();
  last_day date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  start_at timestamptz;
  end_at timestamptz;
  result jsonb;
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_start < date '0001-01-01' OR p_start > p_end OR p_end > last_day THEN
    RAISE EXCEPTION 'Choose a valid reporting period.' USING ERRCODE = '22023';
  END IF;
  IF p_end - p_start >= 90 THEN
    RAISE EXCEPTION 'Choose up to 90 days.' USING ERRCODE = '22023';
  END IF;

  start_at := p_start::timestamp AT TIME ZONE 'Africa/Nairobi';
  end_at := LEAST((p_end + 1)::timestamp AT TIME ZONE 'Africa/Nairobi', observed_at);

  WITH requested AS MATERIALIZED (
    SELECT booking.id, booking.requested_at, (booking.requested_at AT TIME ZONE 'Africa/Nairobi')::date AS day,
      booking.provider_viewed_at, booking.provider_responded_at, booking.actual_start, booking.completed_at,
      CASE
        WHEN booking.status IN ('completed', 'customer_confirmed')
          OR (booking.status = 'resolved' AND booking.completed_at IS NOT NULL) THEN 'completed'
        WHEN booking.status IN ('cancelled_customer', 'cancelled_provider', 'quote_rejected', 'abandoned') THEN 'cancelled'
        WHEN booking.status IN ('submitted', 'provider_viewed', 'quote_pending', 'quote_sent', 'quote_accepted',
            'confirmed', 'scheduled', 'in_progress', 'partially_completed', 'payment_pending') THEN 'open'
        ELSE 'attention'
      END AS disposition
    FROM public.bookings AS booking
    WHERE booking.requested_at >= start_at AND booking.requested_at < end_at AND booking.status <> 'draft'
  ), eligible_payments AS NOT MATERIALIZED (
    -- Same capture eligibility as Platform analytics. A status alone is insufficient.
    SELECT payment.id, payment.booking_id, payment.confirmed_at,
      payment.mpesa_receipt_number, upper(btrim(payment.mpesa_receipt_number)) AS receipt
    FROM public.booking_payments AS payment
    JOIN public.bookings AS booking ON booking.id = payment.booking_id
      AND booking.customer_id = payment.payer_id AND booking.provider_id = payment.provider_id
    JOIN public.provider_wallet_ledger AS credit ON credit.payment_id = payment.id
      AND credit.entry_type = 'credit_payment' AND credit.provider_id = payment.provider_id
      AND credit.amount = payment.provider_amount
    WHERE payment.confirmed_at IS NOT NULL AND isfinite(payment.confirmed_at)
      AND payment.status IN ('completed', 'refunded') AND payment.currency = 'KES' AND payment.payment_method = 'mpesa'
      AND payment.amount_mismatch IS FALSE AND payment.amount > 0 AND payment.amount <> 'NaN'::numeric
      AND payment.amount = payment.provider_amount + payment.platform_fee
  ), canonical_payments AS NOT MATERIALIZED (
    SELECT payment.*
    FROM eligible_payments AS payment
    LEFT JOIN public.booking_payment_settlement_claims AS claim ON claim.booking_id = payment.booking_id
    WHERE claim.payment_id = payment.id OR (claim.booking_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM eligible_payments AS prior
      WHERE prior.booking_id = payment.booking_id
        AND (prior.confirmed_at, prior.id) < (payment.confirmed_at, payment.id)
    ))
  ), captured AS (
    SELECT DISTINCT payment.booking_id
    FROM requested AS request JOIN canonical_payments AS payment ON payment.booking_id = request.id
    WHERE payment.confirmed_at BETWEEN request.requested_at AND observed_at
      AND (NULLIF(payment.receipt, '') IS NULL OR NOT EXISTS (
      -- Preserve global receipt deduplication even if the original booking is outside this cohort.
      SELECT 1 FROM canonical_payments AS prior
      WHERE prior.mpesa_receipt_number IS NOT NULL AND prior.receipt = payment.receipt
        AND (prior.confirmed_at, prior.id) < (payment.confirmed_at, payment.id)
    ))
  ), service_progress AS MATERIALIZED (
    SELECT request.day, request.disposition,
      request.provider_viewed_at BETWEEN request.requested_at AND observed_at AS opened,
      LEAST(quote.sent_at, history.quote_sent_at) IS NOT NULL AS quoted,
      LEAST(quote.accepted_at, history.quote_accepted_at) IS NOT NULL AS quote_accepted,
      request.actual_start BETWEEN request.requested_at AND observed_at AS started,
      request.completed_at BETWEEN request.requested_at AND observed_at AS completed,
      capture.booking_id IS NOT NULL AS settled,
      response.provider_response_at IS NOT NULL OR quote.customer_activity IS TRUE
        OR history.quote_accepted_at IS NOT NULL OR history.quote_rejected_at IS NOT NULL AS responded,
      floor(EXTRACT(EPOCH FROM (response.provider_response_at - request.requested_at)))::bigint AS response_seconds
    FROM requested AS request
    LEFT JOIN captured AS capture ON capture.booking_id = request.id
    CROSS JOIN LATERAL (
      SELECT min(quote.sent_at) AS sent_at,
        min(quote.responded_at) FILTER (WHERE quote.status = 'accepted'
          AND quote.responded_at BETWEEN quote.sent_at AND observed_at) AS accepted_at,
        bool_or(quote.viewed_at BETWEEN quote.sent_at AND observed_at OR (quote.status IN ('accepted', 'rejected')
          AND quote.responded_at BETWEEN quote.sent_at AND observed_at)) AS customer_activity
      FROM public.booking_quotes AS quote
      WHERE quote.booking_id = request.id AND quote.sent_at BETWEEN request.requested_at AND observed_at
    ) AS quote
    CROSS JOIN LATERAL (
      SELECT min(history.created_at) FILTER (WHERE history.to_status = 'quote_sent') AS quote_sent_at,
        min(history.created_at) FILTER (WHERE history.to_status = 'quote_accepted'
          AND (history.from_status = 'quote_sent' OR history.from_status IS NULL)) AS quote_accepted_at,
        min(history.created_at) FILTER (WHERE history.to_status = 'quote_rejected'
          AND history.from_status = 'quote_sent') AS quote_rejected_at,
        min(history.created_at) FILTER (WHERE history.changed_by_role = 'provider'
          AND history.to_status IN ('confirmed', 'cancelled_provider')) AS provider_response_at
      FROM public.booking_status_history AS history
      WHERE history.booking_id = request.id AND history.created_at BETWEEN request.requested_at AND observed_at
        AND history.to_status IN ('quote_sent', 'quote_accepted', 'quote_rejected', 'confirmed', 'cancelled_provider')
    ) AS history
    CROSS JOIN LATERAL (
      SELECT LEAST(
        CASE WHEN request.provider_responded_at BETWEEN request.requested_at AND observed_at
          THEN request.provider_responded_at END,
        history.quote_sent_at, history.provider_response_at
      ) AS provider_response_at
    ) AS response
  ), rental_progress AS MATERIALIZED (
    SELECT (application.created_at AT TIME ZONE 'Africa/Nairobi')::date AS day, application.status,
      CASE WHEN application.status IN ('approved', 'rejected')
        AND application.decided_at BETWEEN application.created_at AND observed_at THEN
        floor(EXTRACT(EPOCH FROM (application.decided_at - application.created_at)))::bigint
      END AS decision_seconds
    FROM public.rental_applications AS application
    WHERE application.created_at >= start_at AND application.created_at < end_at
  ), services_daily AS (
    SELECT day, count(*) AS requested, count(*) FILTER (WHERE completed) AS completed
    FROM service_progress GROUP BY day
  ), rentals_daily AS (
    SELECT day, count(*) AS applied, count(*) FILTER (WHERE status = 'approved') AS approved
    FROM rental_progress GROUP BY day
  ), daily AS (
    SELECT day, COALESCE(requests.requested, 0) AS requested, COALESCE(requests.completed, 0) AS completed,
      COALESCE(applications.applied, 0) AS applied, COALESCE(applications.approved, 0) AS approved
    FROM services_daily AS requests FULL JOIN rentals_daily AS applications USING (day)
  )
  SELECT jsonb_build_object(
    'services', (SELECT jsonb_build_object(
      'requested', count(*),
      'opened', count(*) FILTER (WHERE opened),
      'responded', count(*) FILTER (WHERE responded),
      'quoted', count(*) FILTER (WHERE quoted),
      'quote_accepted', count(*) FILTER (WHERE quote_accepted),
      'started', count(*) FILTER (WHERE started),
      'completed', count(*) FILTER (WHERE completed),
      'settled', count(*) FILTER (WHERE settled),
      'current_open', count(*) FILTER (WHERE disposition = 'open'),
      'current_completed', count(*) FILTER (WHERE disposition = 'completed'),
      'current_cancelled', count(*) FILTER (WHERE disposition = 'cancelled'),
      'current_attention', count(*) FILTER (WHERE disposition = 'attention'),
      'response_samples', count(response_seconds),
      'response_p50_seconds', percentile_disc(0.5) WITHIN GROUP (ORDER BY response_seconds),
      'response_p90_seconds', percentile_disc(0.9) WITHIN GROUP (ORDER BY response_seconds)
    ) FROM service_progress),
    'rentals', (SELECT jsonb_build_object(
      'applied', count(*),
      'new', count(*) FILTER (WHERE status = 'new'),
      'reviewing', count(*) FILTER (WHERE status = 'reviewing'),
      'shortlisted', count(*) FILTER (WHERE status = 'shortlisted'),
      'approved', count(*) FILTER (WHERE status = 'approved'),
      'rejected', count(*) FILTER (WHERE status = 'rejected'),
      'withdrawn', count(*) FILTER (WHERE status = 'withdrawn'),
      'decision_samples', count(decision_seconds),
      'decision_p50_seconds', percentile_disc(0.5) WITHIN GROUP (ORDER BY decision_seconds),
      'decision_p90_seconds', percentile_disc(0.9) WITHIN GROUP (ORDER BY decision_seconds)
    ) FROM rental_progress),
    'daily', COALESCE((SELECT jsonb_agg(to_jsonb(daily) ORDER BY day) FROM daily), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_marketplace_progression(uuid, date, date)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_marketplace_progression(uuid, date, date) TO service_role;

NOTIFY pgrst, 'reload schema';
