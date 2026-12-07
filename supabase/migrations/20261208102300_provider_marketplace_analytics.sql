-- Public provider activity retains the listed business ID, day and action count.
-- Provider reports resolve ownership internally and return aggregates only.
CREATE TABLE IF NOT EXISTS public.provider_marketplace_touch_daily (
  provider_id uuid NOT NULL REFERENCES public.service_providers(id) ON DELETE CASCADE,
  day date NOT NULL,
  metric text NOT NULL CHECK (metric IN ('profile_view', 'service_view', 'request_form_open', 'call_intent', 'whatsapp_intent')),
  touch_count bigint NOT NULL CHECK (touch_count > 0),
  PRIMARY KEY (provider_id, day, metric)
);

ALTER TABLE public.provider_marketplace_touch_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_marketplace_touch_daily FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS provider_marketplace_requested
  ON public.bookings (provider_id, requested_at) WHERE requested_at IS NOT NULL AND status <> 'draft';
CREATE INDEX IF NOT EXISTS provider_marketplace_completed
  ON public.bookings (provider_id, completed_at) WHERE completed_at IS NOT NULL AND status <> 'draft';
CREATE INDEX IF NOT EXISTS provider_marketplace_reviews
  ON public.reviews (provider_id, created_at) WHERE is_hidden IS FALSE;

CREATE OR REPLACE FUNCTION public.record_provider_marketplace_touch(p_provider_id uuid, p_metric text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_provider_id IS NULL OR p_metric IS NULL OR p_metric NOT IN (
    'profile_view', 'service_view', 'request_form_open', 'call_intent', 'whatsapp_intent'
  ) THEN
    RAISE EXCEPTION 'Invalid provider activity.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.provider_marketplace_touch_daily (provider_id, day, metric, touch_count)
  SELECT provider.id, (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date, p_metric, 1
  FROM public.service_providers AS provider
  WHERE provider.id = p_provider_id AND provider.is_active IS TRUE AND provider.account_status = 'active'
    AND (p_metric NOT IN ('service_view', 'request_form_open') OR EXISTS (
      SELECT 1 FROM public.provider_services AS offer
      JOIN public.service_catalog_public AS service ON service.id = offer.service_id
      WHERE offer.provider_id = provider.id AND offer.is_active IS TRUE
    ))
    AND (p_metric <> 'call_intent' OR provider.phone ~ '[0-9]')
    AND (p_metric <> 'whatsapp_intent' OR COALESCE(NULLIF(provider.whatsapp, ''), provider.phone) ~ '[0-9]')
  ON CONFLICT (provider_id, day, metric) DO UPDATE
    SET touch_count = public.provider_marketplace_touch_daily.touch_count + EXCLUDED.touch_count;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_provider_marketplace_analytics(
  p_actor_id uuid, p_start date, p_end date
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET plan_cache_mode = 'force_custom_plan'
AS $$
DECLARE
  observed_at timestamptz := statement_timestamp();
  last_day date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  start_at timestamptz;
  end_at timestamptz;
  owned_provider uuid;
  result jsonb;
BEGIN
  SELECT provider.id INTO owned_provider FROM public.service_providers AS provider
  WHERE provider.user_id = p_actor_id AND public.admin_audit_live_profile(p_actor_id) AND EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_actor_id AND role = 'service_provider' AND is_active IS TRUE
  );
  IF owned_provider IS NULL THEN RAISE EXCEPTION 'Provider access required.' USING ERRCODE = '42501'; END IF;

  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_start < date '0001-01-01' OR p_start > p_end OR p_end > last_day THEN
    RAISE EXCEPTION 'Choose a valid reporting period.' USING ERRCODE = '22023';
  END IF;
  IF p_end - p_start >= 180 THEN RAISE EXCEPTION 'Choose up to 180 days.' USING ERRCODE = '22023'; END IF;

  start_at := p_start::timestamp AT TIME ZONE 'Africa/Nairobi';
  end_at := LEAST((p_end + 1)::timestamp AT TIME ZONE 'Africa/Nairobi', observed_at);

  WITH cohort AS MATERIALIZED (
    SELECT booking.id, booking.service_id, booking.requested_at,
      (booking.requested_at AT TIME ZONE 'Africa/Nairobi')::date AS day,
      booking.provider_responded_at,
      booking.completed_at BETWEEN booking.requested_at AND observed_at AS work_completed,
      CASE
        WHEN booking.status IN ('completed', 'customer_confirmed')
          OR (booking.status = 'resolved' AND booking.completed_at BETWEEN booking.requested_at AND observed_at) THEN 'completed'
        WHEN booking.status IN ('cancelled_customer', 'cancelled_provider', 'abandoned') THEN 'cancelled'
        WHEN booking.status IN ('submitted', 'provider_viewed', 'quote_pending', 'quote_sent', 'quote_accepted',
            'confirmed', 'scheduled', 'in_progress', 'partially_completed', 'payment_pending') THEN 'open'
        ELSE 'attention'
      END AS disposition
    FROM public.bookings AS booking
    WHERE booking.provider_id = owned_provider AND booking.requested_at >= start_at
      AND booking.requested_at < end_at AND booking.status <> 'draft'
  ), request_outcomes AS MATERIALIZED (
    SELECT request.day, request.service_id, request.disposition, request.work_completed,
      response.provider_response_at IS NOT NULL OR quote.customer_activity IS TRUE
        OR history.customer_activity IS TRUE AS responded,
      floor(EXTRACT(EPOCH FROM (response.provider_response_at - request.requested_at)))::bigint AS response_seconds
    FROM cohort AS request
    CROSS JOIN LATERAL (
      SELECT bool_or(quote.viewed_at BETWEEN quote.sent_at AND observed_at OR (quote.status IN ('accepted', 'rejected')
        AND quote.responded_at BETWEEN quote.sent_at AND observed_at)) AS customer_activity
      FROM public.booking_quotes AS quote WHERE quote.booking_id = request.id AND quote.provider_id = owned_provider
        AND quote.sent_at BETWEEN request.requested_at AND observed_at
    ) AS quote
    CROSS JOIN LATERAL (
      SELECT min(history.created_at) FILTER (WHERE history.to_status = 'quote_sent'
        OR (history.changed_by = p_actor_id AND history.changed_by_role = 'provider'
          AND history.to_status IN ('confirmed', 'cancelled_provider'))) AS provider_response_at,
        bool_or(history.to_status IN ('quote_accepted', 'quote_rejected') AND history.from_status = 'quote_sent') AS customer_activity
      FROM public.booking_status_history AS history
      WHERE history.booking_id = request.id AND history.created_at BETWEEN request.requested_at AND observed_at
        AND history.to_status IN ('quote_sent', 'quote_accepted', 'quote_rejected', 'confirmed', 'cancelled_provider')
    ) AS history
    CROSS JOIN LATERAL (
      SELECT LEAST(CASE WHEN request.provider_responded_at BETWEEN request.requested_at AND observed_at
        THEN request.provider_responded_at END, history.provider_response_at) AS provider_response_at
    ) AS response
  ), completed AS MATERIALIZED (
    SELECT booking.service_id, (booking.completed_at AT TIME ZONE 'Africa/Nairobi')::date AS day
    FROM public.bookings AS booking
    WHERE booking.provider_id = owned_provider AND booking.completed_at >= start_at AND booking.completed_at < end_at
      AND booking.status <> 'draft' AND (booking.requested_at IS NULL OR booking.completed_at >= booking.requested_at)
  ), eligible_payments AS NOT MATERIALIZED (
    -- Platform analytics and this provider report use the same credit and capture checks.
    SELECT payment.id, payment.booking_id, payment.provider_id, payment.confirmed_at, payment.amount,
      payment.platform_fee, payment.provider_amount, payment.mpesa_receipt_number,
      upper(btrim(payment.mpesa_receipt_number)) AS receipt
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
    SELECT payment.* FROM eligible_payments AS payment
    LEFT JOIN public.booking_payment_settlement_claims AS claim ON claim.booking_id = payment.booking_id
    WHERE claim.payment_id = payment.id OR (claim.booking_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM eligible_payments AS prior WHERE prior.booking_id = payment.booking_id
        AND (prior.confirmed_at, prior.id) < (payment.confirmed_at, payment.id)
    ))
  ), captures AS MATERIALIZED (
    SELECT (payment.confirmed_at AT TIME ZONE 'Africa/Nairobi')::date AS day,
      payment.amount, payment.platform_fee, payment.provider_amount
    FROM canonical_payments AS payment
    WHERE payment.provider_id = owned_provider AND payment.confirmed_at >= start_at AND payment.confirmed_at < end_at
      AND (NULLIF(payment.receipt, '') IS NULL OR NOT EXISTS (
      SELECT 1 FROM canonical_payments AS prior WHERE prior.mpesa_receipt_number IS NOT NULL
        AND prior.receipt = payment.receipt AND (prior.confirmed_at, prior.id) < (payment.confirmed_at, payment.id)
    ))
  ), payouts AS MATERIALIZED (
    SELECT (payout.processed_at AT TIME ZONE 'Africa/Nairobi')::date AS day, payout.amount
    FROM public.provider_payouts AS payout
    WHERE payout.provider_id = owned_provider AND payout.status = 'completed' AND payout.currency = 'KES'
      AND payout.processed_at >= start_at AND payout.processed_at < end_at
      AND payout.processed_at >= payout.requested_at AND payout.amount > 0 AND payout.amount <> 'NaN'::numeric
  ), social_clicks AS MATERIALIZED (
    SELECT (click.clicked_at AT TIME ZONE 'Africa/Nairobi')::date AS day, click.platform
    FROM public.social_link_clicks AS click WHERE click.provider_id = owned_provider
      AND click.clicked_at >= start_at AND click.clicked_at < end_at
      AND click.platform IN ('website', 'facebook', 'instagram', 'tiktok', 'twitter', 'linkedin', 'youtube')
  ), public_reviews AS MATERIALIZED (
    SELECT review.rating::text::integer AS rating, review.quality_rating::text::integer AS quality,
      review.communication_rating::text::integer AS communication, review.timeliness_rating::text::integer AS timeliness,
      review.professionalism_rating::text::integer AS professionalism, review.value_rating::text::integer AS value
    FROM public.reviews AS review WHERE review.provider_id = owned_provider AND review.is_hidden IS FALSE
      AND review.created_at >= start_at AND review.created_at < end_at
  ), review_dimensions AS (
    SELECT measure.dimension, count(measure.rating) AS count, avg(measure.rating) AS average
    FROM public_reviews AS review
    CROSS JOIN LATERAL (VALUES ('quality', review.quality), ('communication', review.communication),
      ('timeliness', review.timeliness), ('professionalism', review.professionalism), ('value', review.value)) AS measure(dimension, rating)
    GROUP BY measure.dimension HAVING count(measure.rating) > 0
  ), touches AS MATERIALIZED (
    SELECT day, metric, touch_count FROM public.provider_marketplace_touch_daily
    WHERE provider_id = owned_provider AND day BETWEEN p_start AND p_end
  ), reach_totals AS (
    SELECT COALESCE(sum(touch_count) FILTER (WHERE metric = 'profile_view'), 0) AS profile_view,
      COALESCE(sum(touch_count) FILTER (WHERE metric = 'service_view'), 0) AS service_view,
      COALESCE(sum(touch_count) FILTER (WHERE metric = 'request_form_open'), 0) AS request_form_open,
      COALESCE(sum(touch_count) FILTER (WHERE metric = 'call_intent'), 0) AS call_intent,
      COALESCE(sum(touch_count) FILTER (WHERE metric = 'whatsapp_intent'), 0) AS whatsapp_intent
    FROM touches
  ), reach_daily AS (
    SELECT day, COALESCE(sum(touch_count) FILTER (WHERE metric = 'profile_view'), 0) AS profile_view,
      COALESCE(sum(touch_count) FILTER (WHERE metric = 'service_view'), 0) AS service_view,
      COALESCE(sum(touch_count) FILTER (WHERE metric = 'request_form_open'), 0) AS request_form_open,
      COALESCE(sum(touch_count) FILTER (WHERE metric = 'call_intent'), 0) AS call_intent,
      COALESCE(sum(touch_count) FILTER (WHERE metric = 'whatsapp_intent'), 0) AS whatsapp_intent
    FROM touches GROUP BY day
  ), request_days AS (
    SELECT day, count(*) AS requests FROM request_outcomes GROUP BY day
  ), completion_days AS (
    SELECT day, count(*) AS completed_jobs FROM completed GROUP BY day
  ), capture_days AS (
    SELECT day, count(*) AS settled_payments, sum(amount) AS gross_kes,
      sum(platform_fee) AS platform_fees_kes, sum(provider_amount) AS provider_credit_kes
    FROM captures GROUP BY day
  ), payout_days AS (
    SELECT day, count(*) AS completed_payouts, sum(amount) AS paid_out_kes FROM payouts GROUP BY day
  ), social_days AS (
    SELECT day, count(*) AS social_clicks FROM social_clicks GROUP BY day
  ), daily AS (
    SELECT day, COALESCE(requests.requests, 0) AS requests, COALESCE(completions.completed_jobs, 0) AS completed_jobs,
      COALESCE(payments.settled_payments, 0) AS settled_payments, COALESCE(payments.gross_kes, 0) AS gross_kes,
      COALESCE(payments.platform_fees_kes, 0) AS platform_fees_kes, COALESCE(payments.provider_credit_kes, 0) AS provider_credit_kes,
      COALESCE(transfers.completed_payouts, 0) AS completed_payouts, COALESCE(transfers.paid_out_kes, 0) AS paid_out_kes,
      COALESCE(clicks.social_clicks, 0) AS social_clicks,
      jsonb_build_object('profile_view', COALESCE(reach.profile_view, 0), 'service_view', COALESCE(reach.service_view, 0),
        'request_form_open', COALESCE(reach.request_form_open, 0), 'call_intent', COALESCE(reach.call_intent, 0),
        'whatsapp_intent', COALESCE(reach.whatsapp_intent, 0)) AS reach
    FROM request_days AS requests FULL JOIN completion_days AS completions USING (day)
    FULL JOIN capture_days AS payments USING (day) FULL JOIN payout_days AS transfers USING (day)
    FULL JOIN social_days AS clicks USING (day) FULL JOIN reach_daily AS reach USING (day)
  ), service_requests AS (
    SELECT service_id, count(*) AS requests, count(*) FILTER (WHERE responded) AS responded,
      count(*) FILTER (WHERE work_completed) AS cohort_completed FROM request_outcomes GROUP BY service_id
  ), service_completions AS (
    SELECT service_id, count(*) AS completed_jobs FROM completed GROUP BY service_id
  ), top_services AS (
    SELECT service_id, COALESCE(NULLIF(left(btrim(service.name), 300), ''), 'Home service') AS name,
      COALESCE(requests.requests, 0) AS requests, COALESCE(requests.responded, 0) AS responded,
      COALESCE(requests.cohort_completed, 0) AS cohort_completed, COALESCE(completions.completed_jobs, 0) AS completed_jobs
    FROM service_requests AS requests FULL JOIN service_completions AS completions USING (service_id)
    LEFT JOIN public.services AS service ON service.id = COALESCE(requests.service_id, completions.service_id)
    ORDER BY requests DESC, completed_jobs DESC, service_id LIMIT 8
  ), total_events AS (
    SELECT COALESCE(sum(daily.requests), 0) AS requests, COALESCE(sum(daily.completed_jobs), 0) AS completed_jobs,
      COALESCE(sum(daily.settled_payments), 0) AS settled_payments, COALESCE(sum(daily.gross_kes), 0) AS gross_kes,
      COALESCE(sum(daily.platform_fees_kes), 0) AS platform_fees_kes, COALESCE(sum(daily.provider_credit_kes), 0) AS provider_credit_kes,
      COALESCE(sum(daily.completed_payouts), 0) AS completed_payouts, COALESCE(sum(daily.paid_out_kes), 0) AS paid_out_kes,
      COALESCE(sum(daily.social_clicks), 0) AS social_clicks FROM daily
  ), total_request_outcomes AS (
    SELECT count(*) FILTER (WHERE responded) AS responded, count(response_seconds) AS response_samples,
      percentile_disc(0.5) WITHIN GROUP (ORDER BY response_seconds) AS response_p50_seconds,
      percentile_disc(0.9) WITHIN GROUP (ORDER BY response_seconds) AS response_p90_seconds,
      count(*) FILTER (WHERE disposition = 'completed') AS cohort_current_completed,
      count(*) FILTER (WHERE disposition = 'open') AS cohort_open,
      count(*) FILTER (WHERE disposition = 'attention') AS cohort_attention,
      count(*) FILTER (WHERE disposition = 'cancelled') AS cohort_cancelled,
      count(*) FILTER (WHERE work_completed) AS cohort_completed
    FROM request_outcomes
  )
  SELECT jsonb_build_object(
    'totals', (SELECT to_jsonb(events) || to_jsonb(outcomes) FROM total_events AS events CROSS JOIN total_request_outcomes AS outcomes),
    'daily', COALESCE((SELECT jsonb_agg(to_jsonb(daily) ORDER BY day) FROM daily), '[]'::jsonb),
    'services', COALESCE((SELECT jsonb_agg(to_jsonb(top_services) ORDER BY requests DESC, completed_jobs DESC, service_id) FROM top_services), '[]'::jsonb),
    'reach', (SELECT to_jsonb(reach_totals) FROM reach_totals),
    'reviews', jsonb_build_object('count', (SELECT count(*) FROM public_reviews), 'average', (SELECT avg(rating) FROM public_reviews),
      'distribution', (SELECT jsonb_agg(jsonb_build_object('rating', grid.rating, 'count', ratings.count) ORDER BY grid.rating DESC)
        FROM generate_series(1, 5) AS grid(rating)
        CROSS JOIN LATERAL (SELECT count(*) AS count FROM public_reviews WHERE rating = grid.rating) AS ratings),
      'dimensions', COALESCE((SELECT jsonb_agg(to_jsonb(review_dimensions) ORDER BY dimension) FROM review_dimensions), '[]'::jsonb)),
    'social', COALESCE((SELECT jsonb_agg(to_jsonb(platforms) ORDER BY count DESC, platform) FROM (
        SELECT platform, count(*) AS count FROM social_clicks GROUP BY platform
      ) AS platforms), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.record_provider_marketplace_touch(uuid, text),
  public.get_provider_marketplace_analytics(uuid, date, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_provider_marketplace_touch(uuid, text),
  public.get_provider_marketplace_analytics(uuid, date, date) TO service_role;

NOTIFY pgrst, 'reload schema';
