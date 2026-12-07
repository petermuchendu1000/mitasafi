-- This helper runs under the account export dispatcher's ownership. None of
-- the API roles can call it directly or choose an account to export.
CREATE OR REPLACE FUNCTION public.account_export_provider(
  p_user_id uuid,
  p_start timestamptz,
  p_until timestamptz
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH owned AS MATERIALIZED (
    SELECT id, business_name, business_type, provider_type, email, phone, whatsapp,
      languages, years_in_business, team_size, service_radius_km, instant_booking,
      emergency_available, emergency_surcharge_type, emergency_surcharge_amount,
      capacity_mode, max_concurrent_bookings, max_simultaneous_emergencies,
      response_time_minutes, account_status, is_active, is_verified,
      wallet_balance, total_earnings, created_at, updated_at
    FROM public.service_providers WHERE user_id = p_user_id
  )
  SELECT jsonb_build_object(
    'profile', (SELECT to_jsonb(profile) FROM owned AS profile),
    'services', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(offered)
        ORDER BY offered.created_at DESC NULLS LAST, offered.id), '[]'::jsonb))
      FROM (
        SELECT link.id, link.service_id, service.name AS service, link.is_active,
          link.experience_years, link.has_certification, link.verification_status,
          link.capacity_scope, link.capacity_time_window, link.concurrent_units,
          link.max_concurrent_bookings, link.max_daily_bookings, link.max_weekly_bookings,
          CASE WHEN link.custom_pricing->>'type' IN ('fixed', 'starting_from', 'quote',
            'hourly', 'per_sqm', 'quote_only') THEN link.custom_pricing->>'type' END AS price_type,
          CASE WHEN link.custom_pricing->>'amount' ~ '^[0-9]{1,8}(\.[0-9]{1,2})?$'
            THEN (link.custom_pricing->>'amount')::numeric END AS price_amount_kes,
          link.created_at, link.updated_at
        FROM public.provider_services AS link
        LEFT JOIN public.services AS service ON service.id = link.service_id
        WHERE link.provider_id = (SELECT id FROM owned)
        ORDER BY link.created_at DESC NULLS LAST, link.id LIMIT 2001
      ) AS offered
    ),
    'service_areas', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(area)
        ORDER BY area.created_at DESC NULLS LAST, area.id), '[]'::jsonb))
      FROM (
        SELECT id, service_id, area_name, area_type, is_primary_area, travel_fee, currency, created_at
        FROM public.provider_service_areas WHERE provider_id = (SELECT id FROM owned)
        ORDER BY created_at DESC NULLS LAST, id LIMIT 2001
      ) AS area
    ),
    'weekly_availability', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(hours)
        ORDER BY hours.day_of_week, hours.start_time, hours.id), '[]'::jsonb))
      FROM (
        SELECT id, service_id, day_of_week, start_time, end_time, is_active, created_at, updated_at
        FROM public.provider_availability WHERE provider_id = (SELECT id FROM owned)
        ORDER BY day_of_week, start_time, id LIMIT 2001
      ) AS hours
    ),
    'availability_intervals', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(slot)
        ORDER BY slot.available_from, slot.id), '[]'::jsonb))
      FROM (
        SELECT id, service_id, available_from, available_to, is_active, is_exception,
          CASE WHEN recurrence_rule ~ '^FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA)$'
            THEN recurrence_rule END AS recurrence_rule, created_at
        FROM public.provider_availability_intervals WHERE provider_id = (SELECT id FROM owned)
          AND ((is_active IS TRUE AND is_exception IS NOT TRUE
                AND recurrence_rule ~ '^FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA)$')
            OR ((p_start IS NULL OR available_to > p_start)
              AND (p_until IS NULL OR available_from < p_until)))
        ORDER BY available_from, id LIMIT 2001
      ) AS slot
    ),
    'bookings', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(job)
        ORDER BY job.created_at DESC NULLS LAST, job.id), '[]'::jsonb))
      FROM (
        SELECT booking.id, booking.service_id, service.name AS service, booking.booking_flow_type,
          booking.status, booking.created_at, booking.requested_at, booking.scheduled_start,
          booking.scheduled_end, booking.actual_start, booking.actual_end, booking.completed_at,
          booking.agreed_price, booking.currency, booking.payment_status
        FROM public.bookings AS booking
        LEFT JOIN public.services AS service ON service.id = booking.service_id
        WHERE booking.provider_id = (SELECT id FROM owned)
          AND (p_start IS NULL OR booking.created_at >= p_start)
          AND (p_until IS NULL OR booking.created_at < p_until)
        ORDER BY booking.created_at DESC NULLS LAST, booking.id LIMIT 2001
      ) AS job
    ),
    'quotes', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(quote)
        ORDER BY quote.created_at DESC NULLS LAST, quote.id), '[]'::jsonb))
      FROM (
        SELECT id, booking_id, quoted_price, currency, status, created_at, sent_at,
          responded_at, valid_until, superseded_at, revision_count
        FROM public.booking_quotes WHERE provider_id = (SELECT id FROM owned)
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id LIMIT 2001
      ) AS quote
    ),
    'earnings', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(earning)
        ORDER BY earning.created_at DESC, earning.id), '[]'::jsonb))
      FROM (
        SELECT id, booking_id, amount, platform_fee, provider_amount, currency, status,
          created_at, confirmed_at, refunded_at
        FROM public.booking_payments WHERE provider_id = (SELECT id FROM owned)
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC, id LIMIT 2001
      ) AS earning
    ),
    'payouts', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(payout)
        ORDER BY payout.requested_at DESC, payout.id), '[]'::jsonb))
      FROM (
        SELECT id, amount, currency, status, requested_at, processed_at
        FROM public.provider_payouts WHERE provider_id = (SELECT id FROM owned)
          AND (p_start IS NULL OR requested_at >= p_start)
          AND (p_until IS NULL OR requested_at < p_until)
        ORDER BY requested_at DESC, id LIMIT 2001
      ) AS payout
    )
  );
$$;

REVOKE ALL ON FUNCTION public.account_export_provider(uuid, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
