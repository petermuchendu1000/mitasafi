-- Export the landlord's rental configuration and financial activity with
-- explicit projections. Staff access does not establish export ownership.
CREATE OR REPLACE FUNCTION public.account_export_landlord(
  p_user_id uuid, p_start timestamptz, p_until timestamptz
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'settings', (
      SELECT to_jsonb(settings) FROM (
        SELECT s.tenant_maintenance_access, s.application_screening,
          s.accept_partial_payment, s.accept_future_payments, s.enable_chat,
          s.require_renters_insurance, s.enable_staff_access,
          s.late_fee_enabled, s.late_fee_type, s.late_fee_amount,
          s.late_fee_percentage, s.grace_period_days, s.late_fee_applies_to,
          s.mpesa_fee_payer, s.card_fee_payer,
          s.notify_all_tenants_signed, s.notify_any_tenant_signs, s.notify_lease_expiring,
          s.lease_expiry_notice_days, s.notify_payment_made, s.notify_payment_failed,
          s.notify_payment_resubmitted, s.notify_overdue_summary,
          s.overdue_summary_day_1, s.overdue_summary_day_2, s.notify_refund_debited,
          s.notify_refund_received, s.notify_funds_disbursed, s.notify_maintenance_submitted,
          s.notify_maintenance_resolved, s.notify_maintenance_reopened,
          s.notify_maintenance_updated, s.notify_maintenance_comment,
          s.notify_application_submitted, s.notify_insurance_provided_requested,
          s.notify_insurance_provided_unrequested, s.marketing_sms_opt_in,
          s.tenant_notify_invoice_due_day, s.tenant_notify_invoice_late,
          s.tenant_notify_invoice_due_soon, s.tenant_invoice_due_notice_days,
          s.tenant_notify_lease_expiring, s.tenant_lease_expiry_notice_days, s.updated_at
        FROM public.landlord_settings AS s WHERE s.landlord_id = p_user_id
      ) AS settings
    ),
    'buildings', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(building)
        ORDER BY building.created_at NULLS LAST, building.id), '[]'::jsonb))
      FROM (
        SELECT b.id, b.building_type, b.year_built, b.total_floors, b.total_units,
          b.management_type, b.service_charge, b.collection_via_mitasafi,
          b.status, b.created_at, b.updated_at
        FROM public.buildings AS b
        WHERE b.landlord_id = p_user_id
          AND (p_start IS NULL OR b.created_at >= p_start)
          AND (p_until IS NULL OR b.created_at < p_until)
        ORDER BY b.created_at NULLS LAST, b.id LIMIT 2001
      ) AS building
    ),
    'units', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(unit)
        ORDER BY unit.created_at NULLS LAST, unit.id), '[]'::jsonb))
      FROM (
        SELECT u.id, b.id AS building_id, u.unit_type, u.bedrooms, u.bathrooms,
          u.size_sqm, u.has_dsq, u.furnishing, u.monthly_rent, u.rent_negotiable,
          u.deposit_amount, u.deposit_months, u.service_charge,
          CASE WHEN u.currency IN ('KES', 'USD', 'EUR', 'GBP') THEN u.currency END AS currency,
          u.minimum_lease_months, u.maximum_lease_months, u.notice_period_months,
          u.available_from, u.status, u.listing_status, u.created_at, u.updated_at
        FROM public.units AS u
        LEFT JOIN public.buildings AS b ON b.id = u.building_id AND b.landlord_id = p_user_id
        WHERE u.landlord_id = p_user_id
          AND (p_start IS NULL OR u.created_at >= p_start)
          AND (p_until IS NULL OR u.created_at < p_until)
        ORDER BY u.created_at NULLS LAST, u.id LIMIT 2001
      ) AS unit
    ),
    'listings', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(to_jsonb(listing)
        ORDER BY listing.created_at NULLS LAST, listing.id), '[]'::jsonb))
      FROM (
        SELECT l.id, b.id AS building_id, u.id AS unit_id, l.listing_category,
          l.property_type, l.bedrooms, l.bathrooms, l.size_sqft, l.size_sqm, l.size_unit,
          l.condition, l.furnishing, l.parking, l.parking_spaces, l.pet_policy, l.smoking_policy,
          l.hide_exact_address, l.rent_amount, l.rent_negotiable,
          CASE WHEN l.currency IN ('KES', 'USD', 'EUR', 'GBP') THEN l.currency END AS currency,
          l.deposit_amount, l.deposit_months, l.service_charge, l.lease_term, l.min_lease_months,
          l.available_from, l.available_now, l.status, l.published_at, l.created_at, l.updated_at
        FROM public.listings AS l
        LEFT JOIN public.buildings AS b ON b.id = l.building_id AND b.landlord_id = p_user_id
        LEFT JOIN public.units AS u ON u.id = l.unit_id AND u.landlord_id = p_user_id
        WHERE l.landlord_id = p_user_id
          AND (p_start IS NULL OR l.created_at >= p_start)
          AND (p_until IS NULL OR l.created_at < p_until)
        ORDER BY l.created_at NULLS LAST, l.id LIMIT 2001
      ) AS listing
    ),
    -- Financial summaries stand on their own without tenant, unit, lease,
    -- payment, or maintenance record identifiers.
    'leases', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(lease.payload
        ORDER BY lease.created_at NULLS LAST, lease.id), '[]'::jsonb))
      FROM (
        SELECT l.id, l.created_at, jsonb_build_object(
          'created_at', l.created_at, 'start_date', l.start_date, 'end_date', l.end_date,
          'lease_type', l.lease_type, 'monthly_rent', l.monthly_rent, 'rent_due_day', l.rent_due_day,
          'deposit_amount', l.deposit_amount, 'deposit_status', l.deposit_status,
          'deposit_refunded', l.deposit_refunded, 'late_fee_type', l.late_fee_type,
          'late_fee_amount', l.late_fee_amount, 'late_fee_percentage', l.late_fee_percentage,
          'grace_period_days', l.grace_period_days, 'notice_period_months', l.notice_period_months,
          'status', l.status
        ) AS payload
        FROM public.leases AS l
        JOIN public.units AS u ON u.id = l.unit_id AND u.landlord_id = p_user_id
        WHERE l.landlord_id = p_user_id
          AND (p_start IS NULL OR l.created_at >= p_start)
          AND (p_until IS NULL OR l.created_at < p_until)
        ORDER BY l.created_at NULLS LAST, l.id LIMIT 2001
      ) AS lease
    ),
    'rent_payments', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(payment.payload
        ORDER BY payment.payment_date, payment.id), '[]'::jsonb))
      FROM (
        SELECT p.id, p.payment_date, jsonb_build_object(
          'payment_date', p.payment_date, 'amount', p.amount, 'currency', 'KES',
          'payment_type', p.payment_type, 'status', p.status,
          'period_month', p.period_month, 'period_year', p.period_year,
          'period_start', p.period_start, 'period_end', p.period_end
        ) AS payload
        FROM public.payments AS p
        JOIN public.leases AS l ON l.id = p.lease_id AND l.landlord_id = p_user_id
        JOIN public.units AS u ON u.id = l.unit_id AND u.landlord_id = p_user_id
        WHERE (p_start IS NULL OR (p.payment_date::timestamp AT TIME ZONE 'Africa/Nairobi') >= p_start)
          AND (p_until IS NULL OR (p.payment_date::timestamp AT TIME ZONE 'Africa/Nairobi') < p_until)
        ORDER BY p.payment_date, p.id LIMIT 2001
      ) AS payment
    ),
    'maintenance_costs', (
      SELECT public.account_export_checked(coalesce(jsonb_agg(cost.payload
        ORDER BY cost.activity_at NULLS LAST, cost.id), '[]'::jsonb))
      FROM (
        SELECT m.id, coalesce(m.completed_at, m.reported_at) AS activity_at,
          jsonb_build_object(
            'activity_at', coalesce(m.completed_at, m.reported_at), 'category', m.category,
            'estimated_cost', m.estimated_cost, 'actual_cost', m.actual_cost,
            'currency', 'KES', 'status', m.status
          ) AS payload
        FROM public.maintenance_requests AS m
        JOIN public.units AS u ON u.id = m.unit_id AND u.landlord_id = p_user_id
        WHERE m.landlord_id = p_user_id
          AND (m.cost_paid_by IS NULL OR m.cost_paid_by = 'landlord')
          AND (m.estimated_cost IS NOT NULL OR m.actual_cost IS NOT NULL)
          AND (p_start IS NULL OR coalesce(m.completed_at, m.reported_at) >= p_start)
          AND (p_until IS NULL OR coalesce(m.completed_at, m.reported_at) < p_until)
        ORDER BY activity_at NULLS LAST, m.id LIMIT 2001
      ) AS cost
    )
  );
$$;

REVOKE ALL ON FUNCTION public.account_export_landlord(uuid, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
