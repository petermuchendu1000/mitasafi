-- Ownership predicates below are intentionally independent of product roles.
-- Someone can book a service or rent a home in the same account they use for
-- work, and the export must include activity from all their roles.
CREATE INDEX IF NOT EXISTS idx_listing_inquiries_export_owner
  ON public.listing_inquiries (user_id, created_at DESC NULLS LAST, id DESC)
  WHERE user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.account_export_customer(
  p_user_id uuid,
  p_start timestamptz,
  p_until timestamptz
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'saved_rentals', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT id, listing_id, created_at
        FROM public.saved_listings WHERE user_id = p_user_id
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 2001
      ) AS entry
    ),
    'saved_providers', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT id, provider_id, created_at
        FROM public.saved_providers WHERE user_id = p_user_id
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 2001
      ) AS entry
    ),
    'rental_alerts', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT id, created_at, bedrooms_min, bedrooms_max, price_min, price_max,
          available_now, verified_only, notify_email, notify_sms, frequency, is_active
        FROM public.search_alerts WHERE user_id = p_user_id
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 2001
      ) AS entry
    ),
    'search_activity', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT id, created_at, results_count
        FROM public.search_queries WHERE user_id = p_user_id
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 2001
      ) AS entry
    ),
    'rental_inquiries', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC, entry.source ASC))
      FROM (
        SELECT id, listing_id, created_at, status, 'inquiry'::text AS source
        FROM public.inquiries WHERE user_id = p_user_id
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        UNION ALL
        SELECT id, listing_id, created_at, status, 'listing_inquiry'::text
        FROM public.listing_inquiries WHERE user_id = p_user_id
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id DESC, source ASC LIMIT 2001
      ) AS entry
    ),
    'rental_waitlist', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT id, listing_id, created_at, is_active, notify_email, notify_sms
        FROM public.listing_waitlist WHERE user_id = p_user_id
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 2001
      ) AS entry
    ),
    'saved_service_locations', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT id, created_at, location_type
        FROM public.locations WHERE user_id = p_user_id AND is_saved IS TRUE
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 2001
      ) AS entry
    ),
    'service_bookings', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT id, service_id, created_at, requested_at, scheduled_start, scheduled_end,
          completed_at, status, booking_flow_type, quoted_price, agreed_price,
          CASE WHEN currency = 'KES' THEN currency END AS currency
        FROM public.bookings WHERE customer_id = p_user_id
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 2001
      ) AS entry
    ),
    'service_payments', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT pay.id, pay.booking_id, pay.created_at, pay.amount, pay.currency,
          pay.payment_method, pay.status, pay.confirmed_at, pay.refunded_at
        FROM public.booking_payments AS pay
        JOIN public.bookings AS booking ON booking.id = pay.booking_id
        WHERE pay.payer_id = p_user_id AND booking.customer_id = p_user_id
          AND (p_start IS NULL OR pay.created_at >= p_start)
          AND (p_until IS NULL OR pay.created_at < p_until)
        ORDER BY pay.created_at DESC NULLS LAST, pay.id DESC LIMIT 2001
      ) AS entry
    ),
    'service_reviews', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT review.id, review.booking_id, review.created_at, review.rating,
          review.quality_rating, review.communication_rating, review.timeliness_rating,
          review.professionalism_rating, review.value_rating
        FROM public.reviews AS review
        JOIN public.bookings AS booking ON booking.id = review.booking_id
        WHERE review.reviewer_id = p_user_id AND booking.customer_id = p_user_id
          AND (p_start IS NULL OR review.created_at >= p_start)
          AND (p_until IS NULL OR review.created_at < p_until)
        ORDER BY review.created_at DESC NULLS LAST, review.id DESC LIMIT 2001
      ) AS entry
    ),
    'service_disputes', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT dispute.id, dispute.booking_id, dispute.created_at, dispute.resolved_at,
          CASE WHEN dispute.dispute_type IN ('quality', 'pricing', 'cancellation', 'safety', 'damage', 'no_show', 'other')
            THEN dispute.dispute_type END AS dispute_type,
          CASE WHEN dispute.status IN ('open', 'investigating', 'resolved', 'closed') THEN dispute.status END AS status,
          CASE WHEN dispute.refund_status IN ('none', 'pending', 'approved', 'rejected', 'processed')
            THEN dispute.refund_status END AS refund_status,
          dispute.refund_amount
        FROM public.booking_disputes AS dispute
        JOIN public.bookings AS booking ON booking.id = dispute.booking_id
        WHERE booking.customer_id = p_user_id AND dispute.reported_by = p_user_id
          AND dispute.reported_by_role = 'customer'
          AND (p_start IS NULL OR dispute.created_at >= p_start)
          AND (p_until IS NULL OR dispute.created_at < p_until)
        ORDER BY dispute.created_at DESC NULLS LAST, dispute.id DESC LIMIT 2001
      ) AS entry
    ),
    'rental_applications', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT id, listing_id, created_at, decided_at, status, move_in_date,
          lease_months, household_size, monthly_income
        FROM public.rental_applications WHERE applicant_id = p_user_id
          AND (p_start IS NULL OR created_at >= p_start)
          AND (p_until IS NULL OR created_at < p_until)
        ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 2001
      ) AS entry
    ),
    'tenancies', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT lease.id, lease.created_at, lease.start_date, lease.end_date, lease.lease_type,
          lease.status, lease.monthly_rent, lease.rent_due_day, lease.deposit_amount,
          lease.deposit_status, lease.deposit_refunded, lease.terminated_at
        FROM public.leases AS lease
        JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
        WHERE tenant.user_id = p_user_id
          AND (p_start IS NULL OR lease.created_at >= p_start)
          AND (p_until IS NULL OR lease.created_at < p_until)
        ORDER BY lease.created_at DESC NULLS LAST, lease.id DESC LIMIT 2001
      ) AS entry
    ),
    'rent_payments', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT pay.id, pay.lease_id, pay.created_at, pay.payment_date, pay.amount,
          pay.payment_type, pay.payment_method, pay.status, pay.period_start,
          pay.period_end, pay.period_month, pay.period_year, pay.confirmed_at
        FROM public.payments AS pay
        JOIN public.leases AS lease ON lease.id = pay.lease_id
        JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
        WHERE tenant.user_id = p_user_id
          AND (p_start IS NULL OR pay.created_at >= p_start)
          AND (p_until IS NULL OR pay.created_at < p_until)
        ORDER BY pay.created_at DESC NULLS LAST, pay.id DESC LIMIT 2001
      ) AS entry
    ),
    'maintenance_requests', (
      SELECT public.account_export_checked(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC NULLS LAST, entry.id DESC))
      FROM (
        SELECT req.id, req.created_at, req.reported_at, req.category, req.urgency,
          req.status, req.scheduled_date, req.completed_at, req.tenant_rating
        FROM public.maintenance_requests AS req
        JOIN public.tenants AS tenant ON tenant.id = req.tenant_id
        WHERE tenant.user_id = p_user_id
          AND (p_start IS NULL OR req.created_at >= p_start)
          AND (p_until IS NULL OR req.created_at < p_until)
        ORDER BY req.created_at DESC NULLS LAST, req.id DESC LIMIT 2001
      ) AS entry
    )
  );
$$;

REVOKE ALL ON FUNCTION public.account_export_customer(uuid, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
