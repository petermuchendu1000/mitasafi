-- Existing leases establish the amount of a security deposit. A payment attempt
-- freezes the lease and the linked parties before sending a prompt.
CREATE TABLE IF NOT EXISTS public.lease_deposit_payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  merchant_reference text NOT NULL UNIQUE CHECK (merchant_reference COLLATE "C" ~ '^D[A-F0-9]{11}$'),
  channel_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  phone text CHECK (phone COLLATE "C" ~ '^254[17][0-9]{8}$'),
  status text NOT NULL DEFAULT 'initiating' CHECK (status IN (
    'initiating','pending','processing','paid','failed','cancelled','expired','review')),
  provider_transaction_id uuid UNIQUE,
  review_reason text CHECK (review_reason IN ('unknown_start','missing_evidence','receipt_conflict',
    'late_success','lease_changed','legacy_payment','unexpected_reversal','evidence_mismatch')),
  observed_receipt text CHECK (observed_receipt IS NULL OR public.landlord_rent_receipt(observed_receipt) IS NOT DISTINCT FROM observed_receipt),
  observed_at timestamptz CHECK (observed_at IS NULL OR isfinite(observed_at)),
  last_poll_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK ((observed_receipt IS NULL) = (observed_at IS NULL)),
  CHECK (status <> 'paid' OR (provider_transaction_id IS NOT NULL AND observed_receipt IS NOT NULL)),
  CHECK (phone IS NULL OR (status = 'initiating' AND provider_transaction_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS lease_deposit_one_prompt
  ON public.lease_deposit_payment_attempts (lease_id) WHERE status IN ('initiating','pending','processing');
CREATE INDEX IF NOT EXISTS lease_deposit_attempt_recent
  ON public.lease_deposit_payment_attempts (lease_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS lease_deposit_attempt_due_poll
  ON public.lease_deposit_payment_attempts (last_poll_at NULLS FIRST,created_at,id)
  WHERE status IN ('initiating','pending','processing') OR review_reason IN ('unknown_start','missing_evidence');
CREATE INDEX IF NOT EXISTS lease_deposit_legacy_ledger
  ON public.payments (lease_id) WHERE payment_type IN ('deposit','deposit_refund');

CREATE TABLE IF NOT EXISTS public.lease_deposit_receipts (
  lease_id uuid PRIMARY KEY REFERENCES public.leases(id) ON DELETE RESTRICT,
  attempt_id uuid NOT NULL UNIQUE REFERENCES public.lease_deposit_payment_attempts(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL UNIQUE REFERENCES public.payments(id) ON DELETE RESTRICT,
  receipt text NOT NULL UNIQUE CHECK (public.landlord_rent_receipt(receipt) IS NOT DISTINCT FROM receipt),
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  currency text NOT NULL CHECK (currency = 'KES'),
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  paid_on date GENERATED ALWAYS AS ((occurred_at AT TIME ZONE 'Africa/Nairobi')::date) STORED,
  verified_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

ALTER TABLE public.lease_deposit_payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_deposit_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_payment_attempts,public.lease_deposit_receipts
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_lease_deposit_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Verified security deposit receipts are immutable.' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS guard_lease_deposit_receipt ON public.lease_deposit_receipts;
CREATE TRIGGER guard_lease_deposit_receipt BEFORE UPDATE OR DELETE ON public.lease_deposit_receipts
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_receipt();

CREATE OR REPLACE FUNCTION public.lease_has_legacy_deposit_payment(p_lease_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.payments AS payment WHERE payment.lease_id = p_lease_id
      AND payment.payment_type IN ('deposit','deposit_refund')
      AND coalesce(payment.status,'pending') NOT IN ('failed','reversed')
      AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_receipts AS proof WHERE proof.payment_id = payment.id)
  );
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_channel(p_landlord_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT destination.channel_id FROM public.landlord_palpluss_channels AS destination
  WHERE destination.landlord_id = p_landlord_id AND destination.enabled AND destination.verified_at <= statement_timestamp()
    AND public.rent_notice_actor_active(p_landlord_id) AND EXISTS (
      SELECT 1 FROM public.user_roles AS role WHERE role.user_id = p_landlord_id
        AND role.role = 'landlord' AND role.is_active);
$$;

-- A signed/active lease can require a deposit before move-in.
CREATE OR REPLACE FUNCTION public.lease_deposit_contract_active(tenancy public.leases)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(tenancy.status = 'active' AND isfinite(tenancy.start_date) AND tenancy.terminated_at IS NULL
    AND (tenancy.end_date IS NULL OR tenancy.end_date >= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date),false);
$$;

CREATE OR REPLACE FUNCTION public.get_lease_deposits(
  p_actor_id uuid,p_side text,p_lease_id uuid DEFAULT NULL,p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  IF p_side = 'landlord' THEN PERFORM public.require_landlord_rent_actor(p_actor_id);
  ELSIF p_side IS DISTINCT FROM 'tenant' OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
  THEN RAISE EXCEPTION 'Choose a valid security deposit page.' USING ERRCODE = '22023'; END IF;
  IF p_lease_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.utility_lease_scope(p_lease_id) AS scope
    WHERE (p_side = 'landlord' AND scope.landlord_id = p_actor_id)
      OR (p_side = 'tenant' AND scope.renter_id = p_actor_id)) THEN RETURN NULL; END IF;

  WITH scoped AS MATERIALIZED (
    SELECT lease.id AS lease_id,scope.unit_label,lease.deposit_amount AS amount,
      lease.start_date AS lease_start,lease.end_date AS lease_end,
      coalesce(proof.currency,CASE WHEN scope.unit_currency COLLATE "C" ~ '^[A-Z]{3}$' THEN scope.unit_currency END) AS currency,
      CASE WHEN lease.deposit_status IN ('held','partially_refunded','refunded') THEN lease.deposit_status
        WHEN activity.needs_review OR (lease.deposit_status = 'pending' AND legacy.exists) THEN 'review'
        WHEN activity.in_progress THEN 'processing' ELSE 'pending' END AS status,
      CASE WHEN lease.deposit_status IN ('held','partially_refunded') THEN
        greatest(lease.deposit_amount-greatest(coalesce(lease.deposit_refunded,0),0),0) ELSE 0 END AS held,
      CASE WHEN lease.deposit_status IN ('partially_refunded','refunded') THEN
        least(greatest(coalesce(lease.deposit_refunded,0),0),lease.deposit_amount) ELSE 0 END AS refunded,
      proof.receipt,proof.paid_on,
      activity.needs_review OR (lease.deposit_status = 'pending' AND legacy.exists) AS needs_review,
      activity.can_check AS can_check,
      coalesce(lease.deposit_status = 'pending' AND coalesce(lease.deposit_refunded,0) = 0
        AND public.lease_deposit_contract_active(lease) AND scope.unit_currency = 'KES'
        AND scope.renter_id IS DISTINCT FROM scope.landlord_id AND public.rent_notice_actor_active(scope.renter_id)
        AND lease.deposit_amount BETWEEN 1 AND 10000000
        AND proof.lease_id IS NULL AND NOT legacy.exists AND NOT activity.in_progress AND NOT activity.needs_review
        AND public.lease_deposit_channel(scope.landlord_id) IS NOT NULL,false) AS can_pay,
      lease.start_date
    FROM public.leases AS lease JOIN LATERAL public.utility_lease_scope(lease.id) AS scope ON true
    LEFT JOIN public.lease_deposit_receipts AS proof ON proof.lease_id = lease.id
    LEFT JOIN public.lease_deposit_payment_attempts AS paid ON paid.id = proof.attempt_id
    CROSS JOIN LATERAL (SELECT public.lease_has_legacy_deposit_payment(lease.id) AS exists) AS legacy
    CROSS JOIN LATERAL (SELECT
      coalesce(bool_or(attempt.status = 'review' OR attempt.review_reason IS NOT NULL
        OR (attempt.status = 'initiating' AND attempt.provider_transaction_id IS NULL
          AND attempt.created_at <= statement_timestamp()-interval '15 minutes')),false) AS needs_review,
      coalesce(bool_or(attempt.status IN ('initiating','pending','processing')),false) AS in_progress,
      coalesce(bool_or(attempt.renter_id = scope.renter_id AND attempt.landlord_id = scope.landlord_id
        AND attempt.tenant_id = scope.tenant_id AND attempt.unit_id = scope.unit_id
        AND (attempt.status IN ('initiating','pending','processing')
          OR attempt.review_reason IN ('unknown_start','missing_evidence'))),false) AS can_check
      FROM public.lease_deposit_payment_attempts AS attempt WHERE attempt.lease_id = lease.id) AS activity
    WHERE lease.deposit_amount > 0 AND lease.deposit_amount < 'Infinity'::numeric
      AND (p_lease_id IS NULL OR lease.id = p_lease_id)
      AND ((p_side = 'landlord' AND scope.landlord_id = p_actor_id AND (paid.id IS NULL OR paid.landlord_id = p_actor_id))
        OR (p_side = 'tenant' AND scope.renter_id = p_actor_id AND (paid.id IS NULL OR paid.renter_id = p_actor_id)))
  ), totals AS (
    SELECT currency,sum(held) AS held FROM scoped WHERE currency IS NOT NULL AND held > 0 GROUP BY currency
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM scoped),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) - 'start_date' ORDER BY start_date DESC,lease_id DESC)
      FROM (SELECT * FROM scoped ORDER BY start_date DESC,lease_id DESC LIMIT 25 OFFSET p_offset) AS page),'[]'::jsonb),
    'held_totals',coalesce((SELECT jsonb_agg(to_jsonb(totals) ORDER BY currency) FROM totals),'[]'::jsonb),
    'held_total',coalesce((SELECT held FROM totals WHERE currency = 'KES'),0))
  INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_lease_deposit_receipt(),public.lease_has_legacy_deposit_payment(uuid),
  public.lease_deposit_channel(uuid),public.lease_deposit_contract_active(public.leases),
  public.get_lease_deposits(uuid,text,uuid,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_lease_deposits(uuid,text,uuid,integer) TO service_role;

NOTIFY pgrst, 'reload schema';
