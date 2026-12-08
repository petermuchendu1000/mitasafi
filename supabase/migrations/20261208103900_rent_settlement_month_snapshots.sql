-- A snapshot is the matched rent collection total for a Nairobi payment month.
-- It does not certify that all activity on the recipient bank account cleared.
CREATE TABLE IF NOT EXISTS public.rent_settlement_month_snapshots (
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  month date NOT NULL CHECK (isfinite(month) AND extract(day FROM month) = 1),
  payments bigint NOT NULL CHECK (payments > 0),
  collected numeric(20,2) NOT NULL CHECK (collected > 0 AND collected < 'Infinity'::numeric),
  closed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (landlord_id, month)
);

CREATE TABLE IF NOT EXISTS public.rent_settlement_snapshot_payments (
  landlord_id uuid NOT NULL,
  month date NOT NULL,
  attempt_id uuid NOT NULL REFERENCES public.tenant_rent_receipts(attempt_id) ON DELETE RESTRICT,
  bank_entry_id uuid NOT NULL REFERENCES public.rent_settlement_entries(id) ON DELETE RESTRICT,
  PRIMARY KEY (landlord_id, month, attempt_id),
  FOREIGN KEY (landlord_id, month) REFERENCES public.rent_settlement_month_snapshots (landlord_id, month) ON DELETE RESTRICT
);

ALTER TABLE public.rent_settlement_month_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_settlement_snapshot_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rent_settlement_month_snapshots,public.rent_settlement_snapshot_payments
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.landlord_rent_settlement_snapshot(p_actor_id uuid, p_month date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object('closed_at', snapshot.closed_at, 'payments', snapshot.payments, 'collected', snapshot.collected)
  FROM public.rent_settlement_month_snapshots AS snapshot
  WHERE snapshot.landlord_id = p_actor_id AND snapshot.month = p_month;
$$;

CREATE OR REPLACE FUNCTION public.close_rent_settlement_months(p_limit integer DEFAULT 25)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  month_start constant date := date_trunc('month',today::timestamp)::date;
  result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Choose a settlement batch of 1 through 100.' USING ERRCODE = '22023';
  END IF;

  WITH payments AS MATERIALIZED (
    SELECT attempt.landlord_id, date_trunc('month', receipt.paid_on::timestamp)::date AS month,
      receipt.attempt_id, receipt.amount, attempt.review_reason,
      statement_entry.id AS bank_entry_id, match.matched_at
    FROM public.tenant_rent_receipts AS receipt
    JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = receipt.attempt_id
    JOIN public.leases AS lease ON lease.id = attempt.lease_id AND lease.landlord_id = attempt.landlord_id
    LEFT JOIN public.rent_settlement_matches AS match ON match.attempt_id = receipt.attempt_id AND match.source_kind = 'bank'
    LEFT JOIN public.rent_settlement_entries AS statement_entry ON statement_entry.id = match.entry_id
    WHERE receipt.paid_on >= (month_start - interval '12 months')::date AND receipt.paid_on < month_start
      AND attempt.status = 'paid' AND public.admin_audit_live_profile(attempt.landlord_id)
      AND EXISTS (SELECT 1 FROM public.user_roles AS role WHERE role.user_id = attempt.landlord_id
        AND role.role = 'landlord' AND role.is_active)
      AND NOT EXISTS (SELECT 1 FROM public.rent_settlement_month_snapshots AS snapshot
        WHERE snapshot.landlord_id = attempt.landlord_id AND snapshot.month = date_trunc('month',receipt.paid_on::timestamp)::date)
  ), groups AS (
    SELECT landlord_id, month, count(*) AS payments, sum(amount) AS collected
    FROM payments
    WHERE (month + interval '1 month')::date + 3 <= today
    GROUP BY landlord_id, month
    HAVING bool_and(bank_entry_id IS NOT NULL AND matched_at IS NOT NULL AND review_reason IS NULL
      AND NOT public.rent_credit_reversal_submitted(attempt_id)
      AND NOT EXISTS (SELECT 1 FROM public.rent_settlement_entry_conflicts AS conflict WHERE conflict.entry_id = bank_entry_id))
  ), eligible AS MATERIALIZED (
    SELECT groups.* FROM groups
    WHERE NOT EXISTS (
      SELECT 1 FROM public.rent_settlement_sources AS origin
      JOIN public.rent_settlement_entries AS entry ON entry.source_id = origin.id
      LEFT JOIN public.rent_settlement_matches AS match ON match.entry_id = entry.id
      LEFT JOIN public.rent_settlement_entry_conflicts AS conflict ON conflict.entry_id = entry.id
      WHERE origin.landlord_id = groups.landlord_id AND origin.kind = 'bank'
        AND entry.posted_on >= groups.month AND entry.posted_on < groups.month + interval '1 month'
        AND (match.entry_id IS NULL OR conflict.entry_id IS NOT NULL)
    )
    ORDER BY groups.month, groups.landlord_id LIMIT (p_limit + 1)
  ), inserted AS (
    INSERT INTO public.rent_settlement_month_snapshots (landlord_id, month, payments, collected)
    SELECT landlord_id, month, payments, collected FROM eligible ORDER BY month, landlord_id LIMIT p_limit
    ON CONFLICT (landlord_id, month) DO NOTHING RETURNING landlord_id, month
  ), captured AS (
    INSERT INTO public.rent_settlement_snapshot_payments (landlord_id,month,attempt_id,bank_entry_id)
    SELECT payment.landlord_id,payment.month,payment.attempt_id,payment.bank_entry_id
    FROM payments AS payment JOIN inserted USING (landlord_id,month)
    RETURNING 1
  )
  SELECT jsonb_build_object('closed', (SELECT count(*) FROM inserted),
    'captured', (SELECT count(*) FROM captured), 'remaining', (SELECT count(*) FROM eligible) > p_limit) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.landlord_rent_settlement_snapshot(uuid,date),public.close_rent_settlement_months(integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.close_rent_settlement_months(integer) TO service_role;

NOTIFY pgrst, 'reload schema';
