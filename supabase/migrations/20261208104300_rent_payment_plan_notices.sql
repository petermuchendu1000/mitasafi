-- Route accepted payment schedules through the existing consent, queue and delivery worker.
ALTER TABLE public.rent_notices ADD COLUMN IF NOT EXISTS plan_id uuid
  REFERENCES public.rent_payment_plans(id) ON DELETE RESTRICT;
-- Keep the legacy index name so the original migration can replay without widening it.
DROP INDEX IF EXISTS public.rent_notices_bill_milestone;
CREATE UNIQUE INDEX rent_notices_bill_milestone ON public.rent_notices (bill_id,kind)
  WHERE kind <> 'receipt' AND plan_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS rent_notices_plan_milestone ON public.rent_notices (plan_id,due_on,kind)
  WHERE plan_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.rent_notice_obligation(p_bill_id uuid, p_renter_id uuid, p_kind text, p_today date,
  p_plan_id uuid,p_due_on date)
RETURNS TABLE (renter_id uuid, amount numeric, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT renter.user_id, CASE WHEN p_plan_id IS NULL THEN funding.balance ELSE installment.remaining END,
    (CASE p_kind WHEN 'due_soon' THEN schedule.due_on WHEN 'overdue' THEN schedule.grace_ends_on + 4
      ELSE p_today + 1 END)::timestamp AT TIME ZONE 'Africa/Nairobi'
  FROM public.rent_bills AS bill
  JOIN public.leases AS lease ON lease.id = bill.lease_id AND lease.landlord_id = bill.landlord_id
    AND lease.tenant_id = bill.tenant_id AND lease.unit_id = bill.unit_id AND lease.status = 'active'
  JOIN public.tenants AS renter ON renter.id = bill.tenant_id AND renter.created_by = bill.landlord_id
    AND renter.status = 'active'
  JOIN public.units AS unit ON unit.id = bill.unit_id AND unit.landlord_id = bill.landlord_id
  JOIN public.landlord_rent_billing AS billing ON billing.landlord_id = bill.landlord_id AND billing.starts_on <= bill.period_start
  LEFT JOIN public.landlord_settings AS settings ON settings.landlord_id = bill.landlord_id
  CROSS JOIN LATERAL (SELECT bill.amount - public.rent_bill_paid_total(bill.lease_id, bill.period_start, p_today)
    - public.rent_bill_credit_total(bill.id, p_today) AS balance) AS funding
  LEFT JOIN LATERAL (SELECT public.rent_active_payment_plan(bill.id) AS plan) AS accepted ON true
  LEFT JOIN LATERAL (
    SELECT entry.due_on,entry.remaining
    FROM jsonb_to_recordset(accepted.plan->'installments') AS entry(due_on date,remaining numeric)
    WHERE entry.due_on = p_due_on
  ) AS installment ON p_plan_id IS NOT NULL
  CROSS JOIN LATERAL (SELECT coalesce(installment.due_on,bill.due_on) AS due_on,
    coalesce(installment.due_on,bill.grace_ends_on) AS grace_ends_on) AS schedule
  WHERE bill.id = p_bill_id AND (p_renter_id IS NULL OR p_renter_id = renter.user_id)
    AND public.rent_notice_actor_active(renter.user_id) AND public.admin_audit_live_profile(bill.landlord_id)
    AND EXISTS (SELECT 1 FROM public.user_roles AS role WHERE role.user_id = bill.landlord_id AND role.role = 'landlord' AND role.is_active)
    AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = bill.landlord_id))
    AND bill.issued_at <= statement_timestamp() AND bill.period_start <= date_trunc('month', p_today::timestamp)::date
    AND CASE WHEN p_plan_id IS NULL THEN accepted.plan IS NULL
        AND bill.due_on >= (SELECT (rollout.starts_at AT TIME ZONE 'Africa/Nairobi')::date FROM public.rent_notice_rollout AS rollout)
      ELSE (accepted.plan->>'id')::uuid = p_plan_id AND installment.remaining > 0
        AND accepted.plan->>'renter_id' = renter.user_id::text END
    AND public.rent_bill_matches_lease_dates(lease, bill.period_start, p_today) AND funding.balance > 0
    AND (lease.end_date IS NULL OR lease.end_date >= p_today)
    AND (lease.terminated_at IS NULL OR (lease.terminated_at AT TIME ZONE 'Africa/Nairobi')::date >= p_today)
    AND CASE p_kind
      WHEN 'due_soon' THEN coalesce(settings.tenant_notify_invoice_due_soon, true)
        AND schedule.due_on > p_today AND schedule.due_on <= p_today + coalesce(settings.tenant_invoice_due_notice_days, 5)
      WHEN 'due_today' THEN coalesce(settings.tenant_notify_invoice_due_day, true) AND schedule.due_on = p_today
      WHEN 'overdue' THEN coalesce(settings.tenant_notify_invoice_late, true) AND schedule.grace_ends_on BETWEEN p_today - 3 AND p_today - 1
      ELSE false END
    AND NOT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts AS attempt
      WHERE attempt.lease_id = bill.lease_id AND attempt.period_year = EXTRACT(YEAR FROM bill.period_start)::integer
        AND attempt.period_month = EXTRACT(MONTH FROM bill.period_start)::integer
        AND (attempt.status IN ('initiating','pending','processing','review') OR attempt.review_reason IS NOT NULL
          OR public.rent_credit_reversal_submitted(attempt.id)));
$$;

-- Keep the original private signature available for SQL consumers.
CREATE OR REPLACE FUNCTION public.rent_notice_obligation(p_bill_id uuid,p_renter_id uuid,p_kind text,p_today date)
RETURNS TABLE (renter_id uuid,amount numeric,expires_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT * FROM public.rent_notice_obligation(p_bill_id,p_renter_id,p_kind,p_today,NULL::uuid,NULL::date);
$$;

CREATE OR REPLACE FUNCTION public.queue_rent_notices(p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := statement_timestamp();
  today constant date := (now_at AT TIME ZONE 'Africa/Nairobi')::date;
  result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Choose a notice batch of 1 through 200.' USING ERRCODE = '22023';
  END IF;
  WITH bill_milestones AS (
    SELECT bill.id,'due_soon'::text AS kind,NULL::uuid AS plan_id,bill.due_on FROM public.rent_bills AS bill
      WHERE bill.due_on BETWEEN today + 1 AND today + 30
    UNION ALL
    SELECT bill.id,'due_today',NULL::uuid,bill.due_on FROM public.rent_bills AS bill WHERE bill.due_on = today
    UNION ALL
    SELECT bill.id,'overdue',NULL::uuid,bill.due_on FROM public.rent_bills AS bill
      WHERE bill.grace_ends_on BETWEEN today - 3 AND today - 1
    UNION ALL
    SELECT plan.bill_id,CASE WHEN installment.due_on > today THEN 'due_soon'
        WHEN installment.due_on = today THEN 'due_today' ELSE 'overdue' END,plan.id,installment.due_on
    FROM public.rent_payment_plan_installments AS installment
    JOIN public.rent_payment_plans AS plan ON plan.id = installment.plan_id AND plan.status = 'accepted'
    WHERE installment.due_on BETWEEN today - 3 AND today + 30
  ), ready AS MATERIALIZED (
    SELECT receipt.bill_id, attempt.actor_id AS renter_id, event.attempt_id, 'receipt'::text AS kind,
      make_date(receipt.period_year, receipt.period_month, 1) AS month, receipt.amount,
      receipt.currency, NULL::date AS due_on, event.created_at + interval '3 days' AS expires_at,
      0 AS priority, event.created_at AS happened_at, NULL::uuid AS plan_id
    FROM public.tenant_rent_payment_events AS event
    JOIN public.tenant_rent_receipts AS receipt USING (attempt_id)
    JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = event.attempt_id
    WHERE event.created_at >= greatest(now_at - interval '3 days', (SELECT starts_at FROM public.rent_notice_rollout))
      AND event.created_at <= now_at AND public.rent_notice_receipt_allowed(event.attempt_id, attempt.actor_id)
      AND NOT EXISTS (SELECT 1 FROM public.rent_notices AS existing WHERE existing.attempt_id = event.attempt_id)
    UNION ALL
    SELECT bill.id, recipient.renter_id, NULL::uuid, milestone.kind,
      bill.period_start, recipient.amount, bill.currency, milestone.due_on, recipient.expires_at,
      CASE WHEN milestone.kind = 'due_today' THEN 1 WHEN milestone.kind = 'overdue' THEN 2 ELSE 3 END,
      milestone.due_on::timestamp AT TIME ZONE 'Africa/Nairobi',milestone.plan_id
    FROM bill_milestones AS milestone
    JOIN public.rent_bills AS bill ON bill.id = milestone.id
    CROSS JOIN LATERAL public.rent_notice_obligation(bill.id,NULL,milestone.kind,today,
      milestone.plan_id,milestone.due_on) AS recipient
    WHERE NOT EXISTS (SELECT 1 FROM public.rent_notices AS existing
      WHERE existing.bill_id = bill.id AND existing.kind = milestone.kind
        AND existing.plan_id IS NOT DISTINCT FROM milestone.plan_id
        AND (milestone.plan_id IS NULL OR existing.due_on = milestone.due_on))
    ORDER BY priority, happened_at, bill_id, attempt_id LIMIT (p_limit + 1)
  ), queued AS (
    INSERT INTO public.rent_notices (bill_id,renter_id,attempt_id,kind,month,amount,currency,due_on,expires_at,plan_id)
    SELECT bill_id,renter_id,attempt_id,kind,month,amount,currency,due_on,expires_at,plan_id
    FROM ready ORDER BY priority, happened_at, bill_id, attempt_id LIMIT p_limit
    ON CONFLICT DO NOTHING RETURNING id, renter_id, kind
  ), deliveries AS (
    INSERT INTO public.rent_notice_deliveries (notice_id,channel,consent_id)
    SELECT queued.id, preference.channel, preference.consent_id
    FROM queued JOIN public.rent_notice_preferences AS preference ON preference.user_id = queued.renter_id
    CROSS JOIN LATERAL public.rent_notice_contact(queued.renter_id, preference.channel) AS verified
    WHERE preference.contact_signature = verified.signature
      AND (preference.channel <> 'whatsapp' OR queued.kind <> 'overdue')
    RETURNING id
  )
  SELECT jsonb_build_object('notices_queued',(SELECT count(*) FROM queued),'deliveries_queued',
    (SELECT count(*) FROM deliveries),'remaining',(SELECT count(*) FROM ready) > p_limit) INTO result;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.rent_notice_delivery_batch(p_limit integer, p_channels text[], p_now timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := p_now;
  local_time constant timestamp := now_at AT TIME ZONE 'Africa/Nairobi';
  selected record;
  address text;
  amount numeric;
  claimed public.rent_notice_deliveries%ROWTYPE;
  result jsonb := '[]'::jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_channels IS NULL OR cardinality(p_channels) > 3
    OR array_position(p_channels,NULL) IS NOT NULL OR NOT (p_channels <@ ARRAY['email','sms','whatsapp']) THEN
    RAISE EXCEPTION 'Choose a valid notice delivery batch.' USING ERRCODE = '22023';
  END IF;

  WITH stale AS (
    SELECT id FROM public.rent_notice_deliveries WHERE status = 'sending' AND claim_until <= now_at
      ORDER BY claim_until, id LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE public.rent_notice_deliveries AS delivery SET status = CASE
    WHEN channel = 'email' AND attempts < 4 AND first_claim_at > now_at - interval '22 hours' THEN 'retry' ELSE 'unknown' END,
    claim_token = NULL, claim_until = NULL, updated_at = now_at, next_attempt_at = now_at
  FROM stale WHERE stale.id = delivery.id;

  WITH expired AS (
    SELECT delivery.id FROM public.rent_notice_deliveries AS delivery
    JOIN public.rent_notices AS notice ON notice.id = delivery.notice_id
    WHERE delivery.status IN ('pending','retry') AND (notice.expires_at <= now_at
      OR (delivery.first_claim_at IS NOT NULL AND delivery.first_claim_at <= now_at - interval '22 hours'))
    ORDER BY delivery.next_attempt_at, delivery.id LIMIT p_limit FOR UPDATE OF delivery SKIP LOCKED
  )
  UPDATE public.rent_notice_deliveries AS delivery SET status = CASE
    WHEN delivery.attempts > 0 THEN 'unknown' ELSE 'suppressed' END, updated_at = now_at
  FROM expired WHERE expired.id = delivery.id;

  FOR selected IN
    SELECT delivery.id, delivery.channel, delivery.consent_id, delivery.attempts, delivery.payload_amount,
      notice.renter_id, notice.kind, notice.month, notice.currency, notice.due_on,
      notice.attempt_id, notice.created_at, notice.bill_id, notice.amount AS notice_amount, notice.plan_id
    FROM public.rent_notice_deliveries AS delivery JOIN public.rent_notices AS notice ON notice.id = delivery.notice_id
    WHERE delivery.status IN ('pending','retry') AND delivery.channel = ANY (p_channels)
      AND delivery.next_attempt_at <= now_at AND notice.expires_at > now_at AND delivery.attempts < 4
      AND public.rent_notice_external_open(notice.kind, now_at)
    ORDER BY delivery.next_attempt_at, delivery.id LIMIT p_limit FOR UPDATE OF delivery SKIP LOCKED
  LOOP
    SELECT verified.address INTO address FROM public.rent_notice_preferences AS preference
    CROSS JOIN LATERAL public.rent_notice_contact(selected.renter_id, selected.channel) AS verified
    WHERE preference.user_id = selected.renter_id AND preference.channel = selected.channel
      AND preference.consent_id = selected.consent_id AND preference.contact_signature = verified.signature;
    amount := NULL;
    IF address IS NOT NULL THEN
      IF selected.kind = 'receipt' THEN
        IF public.rent_notice_receipt_allowed(selected.attempt_id, selected.renter_id) THEN amount := selected.notice_amount; END IF;
      ELSIF selected.channel <> 'whatsapp' OR selected.kind <> 'overdue' THEN
        SELECT obligation.amount INTO amount FROM public.rent_notice_obligation(selected.bill_id,
          selected.renter_id, selected.kind, local_time::date,selected.plan_id,selected.due_on) AS obligation;
      END IF;
    END IF;
    IF amount IS NULL OR (selected.attempts > 0 AND amount IS DISTINCT FROM selected.payload_amount) THEN
      UPDATE public.rent_notice_deliveries SET status = CASE
        WHEN selected.attempts > 0 THEN 'unknown' ELSE 'suppressed' END, updated_at = now_at WHERE id = selected.id;
      CONTINUE;
    END IF;

    UPDATE public.rent_notice_deliveries SET status = 'sending', payload_amount = amount,
      attempts = attempts + 1, first_claim_at = coalesce(first_claim_at, now_at), claim_token = gen_random_uuid(),
      claim_until = now_at + interval '15 minutes', updated_at = now_at
    WHERE id = selected.id RETURNING * INTO claimed;
    result := result || jsonb_build_array(jsonb_build_object('id', claimed.id, 'claim_token', claimed.claim_token,
      'channel', claimed.channel, 'kind', selected.kind, 'contact', address, 'amount', amount,
      'month', to_char(selected.month,'YYYY-MM'), 'currency', selected.currency, 'due_on', selected.due_on,
      'attempt_id', selected.attempt_id, 'created_at', selected.created_at,
      'payment_plan', selected.plan_id IS NOT NULL,
      'attempts', claimed.attempts, 'first_claim_at', claimed.first_claim_at));
  END LOOP;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_rent_notices(p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('channel', coalesce((
    SELECT preference.channel FROM public.rent_notice_preferences AS preference
    CROSS JOIN LATERAL public.rent_notice_contact(p_actor_id, preference.channel) AS verified
    WHERE preference.user_id = p_actor_id AND preference.contact_signature = verified.signature), 'in_app'),
    'available_channels', to_jsonb(ARRAY['in_app']::text[]
      || CASE WHEN EXISTS (SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'email')) THEN ARRAY['email'] ELSE ARRAY[]::text[] END
      || CASE WHEN EXISTS (SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'sms')) THEN ARRAY['sms','whatsapp'] ELSE ARRAY[]::text[] END),
    'notices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', notice.id, 'kind', notice.kind,
      'month', to_char(notice.month,'YYYY-MM'), 'amount', notice.amount, 'currency', notice.currency,
      'due_on', notice.due_on, 'attempt_id', notice.attempt_id, 'created_at', notice.created_at,
      'payment_plan', notice.plan_id IS NOT NULL,
      'unit_label', unit.unit_number) ORDER BY notice.created_at DESC, notice.id DESC)
      FROM (SELECT item.* FROM public.rent_notices AS item WHERE item.renter_id = p_actor_id
        ORDER BY item.created_at DESC, item.id DESC LIMIT 50) AS notice
      LEFT JOIN public.rent_bills AS bill ON bill.id = notice.bill_id
      LEFT JOIN public.units AS unit ON unit.id = bill.unit_id AND unit.landlord_id = bill.landlord_id
        AND (notice.kind = 'receipt' OR EXISTS (SELECT 1 FROM public.tenants AS occupant
          WHERE occupant.id = bill.tenant_id AND occupant.user_id = p_actor_id))), '[]'::jsonb))
  WHERE public.rent_notice_actor_active(p_actor_id);
$$;

REVOKE ALL ON FUNCTION public.rent_notice_obligation(uuid,uuid,text,date,uuid,date)
  FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst, 'reload schema';
