CREATE INDEX IF NOT EXISTS admin_analytics_bookings_requested
  ON public.bookings (requested_at) WHERE requested_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS admin_analytics_bookings_completed
  ON public.bookings (completed_at) WHERE completed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS admin_analytics_booking_payments_confirmed
  ON public.booking_payments (confirmed_at)
  WHERE confirmed_at IS NOT NULL AND status IN ('completed', 'refunded')
    AND currency = 'KES' AND payment_method = 'mpesa';

CREATE OR REPLACE FUNCTION public.get_admin_platform_analytics(p_admin_id uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = '' SET plan_cache_mode = 'force_custom_plan'
AS $$
DECLARE
  start_at timestamptz;
  end_at timestamptz;
  bucket_size integer;
  result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles AS role
    JOIN public.profiles AS profile ON profile.id = role.user_id
    WHERE role.user_id = p_admin_id AND role.role = 'admin' AND role.is_active IS TRUE
      AND profile.metadata->>'erased_at' IS NULL
      AND COALESCE(profile.email NOT LIKE '%@erased.invalid', true)
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
    OR p_from < date '0001-01-01' OR p_to > (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
    OR p_to < p_from OR p_to - p_from >= 366 THEN
    RAISE EXCEPTION 'Choose up to 366 calendar days ending today or earlier.' USING ERRCODE = '22023';
  END IF;

  start_at := p_from::timestamp AT TIME ZONE 'Africa/Nairobi';
  end_at := LEAST((p_to + 1)::timestamp AT TIME ZONE 'Africa/Nairobi', statement_timestamp());
  bucket_size := CASE WHEN p_to - p_from < 31 THEN 1 ELSE 7 END;

  WITH requested AS MATERIALIZED (
    SELECT booking.service_id, (booking.requested_at AT TIME ZONE 'Africa/Nairobi')::date AS day,
      CASE
        WHEN booking.status IN ('completed', 'customer_confirmed')
          OR (booking.status = 'resolved' AND booking.completed_at IS NOT NULL) THEN 'completed'
        WHEN booking.status IN ('cancelled_customer', 'cancelled_provider', 'quote_rejected', 'abandoned') THEN 'cancelled'
        WHEN booking.status IN ('submitted', 'provider_viewed', 'quote_pending', 'quote_sent', 'quote_accepted',
            'confirmed', 'scheduled', 'in_progress', 'partially_completed', 'payment_pending') THEN 'inProgress'
        ELSE 'needsAttention'
      END AS stage
    FROM public.bookings AS booking
    WHERE booking.requested_at >= start_at AND booking.requested_at < end_at
  ), completed AS (
    -- Work completion is timed independently from the request cohort. Bookings
    -- from earlier periods can complete here; rework uses the latest recorded completion.
    SELECT (booking.completed_at AT TIME ZONE 'Africa/Nairobi')::date AS day
    FROM public.bookings AS booking
    WHERE booking.completed_at >= start_at AND booking.completed_at < end_at
  ), eligible_payments AS NOT MATERIALIZED (
    SELECT payment.id, payment.booking_id, payment.confirmed_at, payment.amount,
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
      -- Historic settlements predate booking-level claims. Select the original
      -- credit across all dates, even when a duplicate falls in the export window.
      SELECT 1 FROM eligible_payments AS prior
      WHERE prior.booking_id = payment.booking_id
        AND (prior.confirmed_at, prior.id) < (payment.confirmed_at, payment.id)
    ))
  ), captures AS (
    SELECT (payment.confirmed_at AT TIME ZONE 'Africa/Nairobi')::date AS day, payment.amount
    FROM canonical_payments AS payment
    WHERE payment.confirmed_at >= start_at AND payment.confirmed_at < end_at
      AND (NULLIF(payment.receipt, '') IS NULL OR NOT EXISTS (
      -- Legacy case/whitespace variations of the same M-Pesa receipt are one charge.
      SELECT 1 FROM canonical_payments AS prior
      WHERE prior.mpesa_receipt_number IS NOT NULL AND prior.receipt = payment.receipt
        AND (prior.confirmed_at, prior.id) < (payment.confirmed_at, payment.id)
    ))
  ), requests_by_bucket AS (
    SELECT (day - p_from) / bucket_size AS bucket, count(*) AS requests FROM requested GROUP BY 1
  ), completions_by_bucket AS (
    SELECT (day - p_from) / bucket_size AS bucket, count(*) AS completed FROM completed GROUP BY 1
  ), captures_by_bucket AS (
    SELECT (day - p_from) / bucket_size AS bucket, count(*) AS captures, sum(amount) AS gross_kes FROM captures GROUP BY 1
  ), series AS (
    SELECT p_from + grid.bucket * bucket_size AS first_day,
      LEAST(p_to, p_from + (grid.bucket + 1) * bucket_size - 1) AS last_day,
      COALESCE(requests.requests, 0) AS requests, COALESCE(completions.completed, 0) AS completed,
      COALESCE(captures.captures, 0) AS captures, COALESCE(captures.gross_kes, 0) AS gross_kes
    FROM generate_series(0, (p_to - p_from) / bucket_size) AS grid(bucket)
    LEFT JOIN requests_by_bucket AS requests USING (bucket)
    LEFT JOIN completions_by_bucket AS completions USING (bucket)
    LEFT JOIN captures_by_bucket AS captures USING (bucket)
  ), category_totals AS (
    SELECT category.id, regexp_replace(category.name, '^[[:space:]]+|[[:space:]]+$', '', 'g') AS name, count(*) AS requests
    FROM requested
    LEFT JOIN public.services AS service ON service.id = requested.service_id
    LEFT JOIN public.service_categories AS category ON category.id = service.category_id AND category.name ~ '[^[:space:]]'
    GROUP BY category.id, category.name
  ), top_categories AS (
    SELECT * FROM category_totals WHERE id IS NOT NULL
    ORDER BY requests DESC, name COLLATE "C", id LIMIT 8
  ), total_series AS (
    SELECT sum(requests) AS requests, sum(completed) AS completed, sum(captures) AS captures, sum(gross_kes) AS gross_kes,
      jsonb_agg(jsonb_build_object('start', first_day, 'end', last_day, 'requests', requests,
        'completed', completed, 'settledPayments', captures, 'grossKes', gross_kes) ORDER BY first_day) AS items
    FROM series
  ), status_mix AS (
    SELECT jsonb_build_object(
      'inProgress', count(*) FILTER (WHERE stage = 'inProgress'),
      'completed', count(*) FILTER (WHERE stage = 'completed'),
      'cancelled', count(*) FILTER (WHERE stage = 'cancelled'),
      'needsAttention', count(*) FILTER (WHERE stage = 'needsAttention')
    ) AS items FROM requested
  ), active_providers AS (
    SELECT count(*) AS total FROM public.service_providers AS provider
    WHERE provider.account_status = 'active' AND provider.is_active IS TRUE AND EXISTS (
      SELECT 1 FROM public.provider_services AS listing
      JOIN public.service_catalog_public AS service ON service.id = listing.service_id
      WHERE listing.provider_id = provider.id AND listing.is_active IS TRUE
    )
  ), category_summary AS (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'requests', requests)
      ORDER BY requests DESC, name COLLATE "C", id), '[]'::jsonb) AS items,
      COALESCE(sum(requests), 0) AS top_requests
    FROM top_categories
  )
  SELECT jsonb_build_object('from', p_from, 'to', p_to,
    'granularity', CASE bucket_size WHEN 1 THEN 'day' ELSE 'week' END,
    'totals', jsonb_build_object('requests', totals.requests, 'completed', totals.completed, 'currentActiveProviders', active.total,
      'settledPayments', totals.captures, 'grossKes', totals.gross_kes),
    'series', totals.items, 'categories', categories.items, 'statusMix', status_mix.items,
    'otherCategoryRequests', totals.requests - categories.top_requests - uncatalogued.requests,
    'unknownCategoryRequests', uncatalogued.requests)
  INTO result
  FROM total_series AS totals CROSS JOIN status_mix CROSS JOIN active_providers AS active
  CROSS JOIN category_summary AS categories
  CROSS JOIN LATERAL (SELECT COALESCE(sum(requests), 0) AS requests FROM category_totals WHERE id IS NULL) AS uncatalogued;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_platform_analytics(uuid, date, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_platform_analytics(uuid, date, date) TO service_role;

COMMENT ON FUNCTION public.get_admin_platform_analytics(uuid, date, date) IS
  'Admin-only aggregate service analytics. Uses Africa/Nairobi dates and gross matchable M-Pesa captures before refunds.';
