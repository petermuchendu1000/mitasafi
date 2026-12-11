-- A deduction reduces the lease's held liability without creating a cash movement.
ALTER TABLE public.leases
  ADD COLUMN IF NOT EXISTS deposit_deducted numeric(12,2) NOT NULL DEFAULT 0
    CHECK (deposit_deducted >= 0 AND deposit_deducted < 'Infinity'::numeric);

CREATE TABLE IF NOT EXISTS public.lease_deposit_deductions (
  statement_id uuid PRIMARY KEY REFERENCES public.lease_move_out_statements(id) ON DELETE RESTRICT,
  lease_id uuid NOT NULL UNIQUE REFERENCES public.leases(id) ON DELETE RESTRICT,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount < 'Infinity'::numeric),
  currency text NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
  posted_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(posted_at))
);
ALTER TABLE public.lease_deposit_deductions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_deductions FROM PUBLIC,anon,authenticated,service_role;

DROP TRIGGER IF EXISTS guard_lease_deposit_deduction ON public.lease_deposit_deductions;
CREATE TRIGGER guard_lease_deposit_deduction BEFORE UPDATE OR DELETE
  ON public.lease_deposit_deductions FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_receipt();

CREATE OR REPLACE FUNCTION public.guard_lease_deposit_deduction_projection()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.deposit_deducted = 0 THEN RETURN NEW; END IF;
  ELSIF OLD.deposit_deducted IS NOT DISTINCT FROM NEW.deposit_deducted THEN
    RETURN NEW;
  ELSIF OLD.deposit_deducted = 0 AND EXISTS (
    SELECT 1 FROM public.lease_deposit_deductions AS posted
    WHERE posted.lease_id = OLD.id AND posted.amount = NEW.deposit_deducted
      AND posted.landlord_id = OLD.landlord_id AND NEW.landlord_id = OLD.landlord_id
      AND NEW.deposit_amount = OLD.deposit_amount
      AND NEW.deposit_status IS NOT DISTINCT FROM OLD.deposit_status
      AND NEW.deposit_refunded IS NOT DISTINCT FROM OLD.deposit_refunded
  ) THEN RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Agreed security deposit deductions require a ledger entry.' USING ERRCODE = '23514';
END;
$$;

DROP TRIGGER IF EXISTS guard_lease_deposit_deduction_projection ON public.leases;
CREATE TRIGGER guard_lease_deposit_deduction_projection BEFORE INSERT OR UPDATE OF deposit_deducted
  ON public.leases FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_deduction_projection();


CREATE OR REPLACE FUNCTION public.guard_lease_deposit_ledger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND to_jsonb(OLD) - ARRAY['notes','updated_at'] = to_jsonb(NEW) - ARRAY['notes','updated_at']
  THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'confirmed' AND NEW.status = 'reversed' AND
    (to_jsonb(OLD)-ARRAY['status','updated_at']) = (to_jsonb(NEW)-ARRAY['status','updated_at'])
    AND EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements AS proof
      JOIN public.lease_deposit_refund_evidence_events AS reversal ON reversal.authorization_id = proof.authorization_id
        AND reversal.transaction_id = proof.transaction_id AND reversal.reversal_applied
      WHERE proof.payment_id = OLD.id) THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' AND OLD.payment_type IN ('deposit','deposit_refund') AND (
    EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE payment_id = OLD.id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE payment_id = OLD.id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_deductions WHERE lease_id = OLD.lease_id)) THEN
    RAISE EXCEPTION 'Verified security deposit ledger evidence is immutable.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.payment_type IN ('deposit','deposit_refund')
    AND coalesce(NEW.status,'pending') NOT IN ('failed','reversed') THEN
    PERFORM 1 FROM public.leases WHERE id = NEW.lease_id FOR SHARE;
    IF TG_OP = 'INSERT' AND public.lease_deposit_refund_payment_matches(NEW) THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE lease_id = NEW.lease_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE lease_id = NEW.lease_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_deductions WHERE lease_id = NEW.lease_id) THEN
      RAISE EXCEPTION 'This security deposit already has verified payment evidence.' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.lease_deposit_payment_attempts
      WHERE lease_id = NEW.lease_id AND status IN ('initiating','pending','processing','review','paid'))
      AND NOT (TG_OP = 'INSERT' AND NEW.payment_type = 'deposit' AND NEW.payment_method = 'mpesa'
        AND NEW.status = 'confirmed' AND NEW.auto_matched IS TRUE AND EXISTS (
          SELECT 1 FROM public.lease_deposit_payment_attempts AS attempt WHERE attempt.lease_id = NEW.lease_id
            AND attempt.status = 'paid' AND attempt.provider_transaction_id IS NOT NULL
            AND attempt.id::text = NEW.metadata->>'lease_deposit_attempt_id'
            AND attempt.merchant_reference = NEW.reference_number AND attempt.observed_receipt = NEW.mpesa_receipt
            AND attempt.observed_at = NEW.confirmed_at AND attempt.amount = NEW.amount
            AND (attempt.observed_at AT TIME ZONE 'Africa/Nairobi')::date = NEW.payment_date))
    THEN RAISE EXCEPTION 'This security deposit has a payment that needs a verified outcome.' USING ERRCODE = '23514'; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_verified_lease_deposit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF ROW(OLD.deposit_amount,OLD.deposit_status,OLD.deposit_refunded) IS NOT DISTINCT FROM
    ROW(NEW.deposit_amount,NEW.deposit_status,NEW.deposit_refunded) THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements AS proof
      JOIN public.payments AS payment ON payment.id = proof.payment_id
      WHERE proof.lease_id = OLD.id AND NEW.deposit_amount = OLD.deposit_amount
        AND ((payment.status = 'confirmed' AND OLD.deposit_status IN ('held','partially_refunded')
          AND proof.prior_refunded = coalesce(OLD.deposit_refunded,0)
          AND NEW.deposit_refunded = proof.prior_refunded + proof.amount
          AND NEW.deposit_status = CASE WHEN NEW.deposit_refunded = OLD.deposit_amount THEN 'refunded' ELSE 'partially_refunded' END
          AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS reversal
            WHERE reversal.authorization_id = proof.authorization_id AND reversal.status = 'REVERSED'))
        OR (payment.status = 'reversed' AND OLD.deposit_refunded = proof.prior_refunded + proof.amount
          AND NEW.deposit_refunded = proof.prior_refunded
          AND NEW.deposit_status = proof.prior_status
          AND EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS reversal
            WHERE reversal.authorization_id = proof.authorization_id AND reversal.transaction_id = proof.transaction_id
              AND reversal.reversal_applied))))
  THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE lease_id = OLD.id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE lease_id = OLD.id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_deductions WHERE lease_id = OLD.id) THEN
    RAISE EXCEPTION 'Verified security deposit terms require an authorized adjustment.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lease_move_out_scope(p_lease_id uuid)
RETURNS TABLE (lease_id uuid,tenant_id uuid,renter_id uuid,landlord_id uuid,unit_id uuid,unit_label text,
  ended_on date,held numeric,currency text,blocked_reason text,draft_scope text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT tenancy.id,scope.tenant_id,scope.renter_id,scope.landlord_id,scope.unit_id,scope.unit_label,
    ending.ended_on,funds.held,funds.currency,
    CASE WHEN ending.ended_on IS NULL OR ending.ended_on > local_day.today THEN 'lease_open'
      WHEN scope.renter_id IS NULL OR scope.renter_id = scope.landlord_id OR NOT public.rent_notice_actor_active(scope.renter_id)
        THEN 'renter_unlinked'
      WHEN coalesce(tenancy.deposit_deductions,'[]'::jsonb) <> '[]'::jsonb
        OR EXISTS (SELECT 1 FROM public.lease_deposit_payment_attempts AS attempt WHERE attempt.lease_id = tenancy.id
          AND (attempt.status IN ('initiating','pending','processing','review') OR attempt.review_reason IS NOT NULL))
        OR EXISTS (SELECT 1 FROM public.payments AS payment WHERE payment.lease_id = tenancy.id
          AND payment.payment_type IN ('deposit','deposit_refund') AND coalesce(payment.status,'pending') IN ('pending','disputed'))
        OR (proof.lease_id IS NOT NULL AND (payer.landlord_id,payer.renter_id,payer.tenant_id,payer.unit_id)
          IS DISTINCT FROM (scope.landlord_id,scope.renter_id,scope.tenant_id,scope.unit_id))
        THEN 'payment_review'
      WHEN funds.held <= 0 OR funds.currency IS NULL THEN 'no_held_balance' END,
    encode(sha256(convert_to(jsonb_build_array(tenancy.id,scope.landlord_id,scope.renter_id,scope.tenant_id,
      scope.unit_id,ending.ended_on,funds.held,funds.currency)::text,'UTF8')),'hex') AS draft_scope
  FROM public.leases AS tenancy
  JOIN LATERAL public.utility_lease_scope(tenancy.id) AS scope ON true
  LEFT JOIN public.lease_deposit_receipts AS proof ON proof.lease_id = tenancy.id
  LEFT JOIN public.lease_deposit_payment_attempts AS payer ON payer.id = proof.attempt_id
  CROSS JOIN LATERAL (SELECT (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date AS today) AS local_day
  CROSS JOIN LATERAL (SELECT CASE WHEN tenancy.status IN ('terminated','expired','renewed')
    AND (tenancy.terminated_at IS NULL OR (isfinite(tenancy.terminated_at) AND tenancy.terminated_at <= statement_timestamp()))
    THEN CASE WHEN tenancy.terminated_at IS NOT NULL THEN (tenancy.terminated_at AT TIME ZONE 'Africa/Nairobi')::date
      WHEN isfinite(tenancy.end_date) THEN tenancy.end_date END END AS ended_on) AS ending
  CROSS JOIN LATERAL (
    SELECT CASE WHEN tenancy.deposit_status IN ('held','partially_refunded') AND tenancy.deposit_amount > 0
        AND tenancy.deposit_amount < 'Infinity'::numeric AND coalesce(tenancy.deposit_refunded,0)
          BETWEEN 0 AND tenancy.deposit_amount
      THEN greatest(tenancy.deposit_amount-coalesce(tenancy.deposit_refunded,0)-tenancy.deposit_deducted,0)
      ELSE 0 END AS held,
      coalesce(proof.currency,CASE WHEN scope.unit_currency COLLATE "C" ~ '^[A-Z]{3}$' THEN scope.unit_currency END) AS currency
  ) AS funds
  WHERE tenancy.id = p_lease_id;
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_context(p_statement_id uuid)
RETURNS TABLE (statement_id uuid,lease_id uuid,landlord_id uuid,renter_id uuid,unit_label text,amount numeric,currency text,
  association_ok boolean,held_ok boolean,contact_digest bytea,last4 text,recipient_status text,recipient_token text,
  source_status text,source_id uuid,consent_id uuid,authorization_id uuid,authorized_at timestamptz,
  authorization_token text,current_authorization boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT agreement.id,agreement.lease_id,agreement.landlord_id,agreement.renter_id,agreement.unit_label,
    agreement.return_amount,agreement.currency,binding.matches,
    binding.matches AND tenancy.blocked_reason IS NULL AND
      ROW(agreement.held,agreement.currency,agreement.ended_on) IS NOT DISTINCT FROM ROW(tenancy.held + coalesce(posted.amount,0),tenancy.currency,tenancy.ended_on),
    contact.digest,contact.last4,
    CASE WHEN contact.digest IS NULL AND consent.id IS NULL THEN 'unverified'
      WHEN consent.id IS NULL THEN 'not_confirmed'
      WHEN consent.contact_digest = contact.digest THEN 'confirmed' ELSE 'changed' END,
    CASE WHEN contact.digest IS NOT NULL THEN encode(public.lease_deposit_refund_mac('recipient',
      jsonb_build_array(agreement.id,agreement.draft_scope,encode(contact.digest,'hex'))),'hex') END,
    CASE WHEN source.id IS NULL THEN 'missing' WHEN source.status = 'active'
      AND public.lease_deposit_refund_landlord_eligible(agreement.landlord_id) THEN 'verified' ELSE 'suspended' END,
    source.id,consent.id,saved.id,saved.authorized_at,
    CASE WHEN source.id IS NOT NULL AND consent.contact_digest = contact.digest THEN
      encode(public.lease_deposit_refund_mac('authorization',
        jsonb_build_array(agreement.id,agreement.draft_scope,agreement.return_amount,agreement.currency,source.id,consent.id,
          cancellation.id)),'hex') END,
    coalesce(saved.source_id = source.id AND source.status = 'active' AND saved.consent_id = consent.id
      AND consent.contact_digest = contact.digest AND public.lease_deposit_refund_landlord_eligible(agreement.landlord_id),false)
  FROM public.lease_move_out_statements AS agreement
  LEFT JOIN public.lease_deposit_deductions AS posted ON posted.statement_id = agreement.id
  LEFT JOIN LATERAL public.lease_move_out_scope(agreement.lease_id) AS tenancy ON true
  CROSS JOIN LATERAL (SELECT tenancy.lease_id IS NOT NULL
    AND ROW(agreement.landlord_id,agreement.renter_id,agreement.tenant_id,agreement.unit_id) IS NOT DISTINCT FROM
      ROW(tenancy.landlord_id,tenancy.renter_id,tenancy.tenant_id,tenancy.unit_id) AS matches) AS binding
  LEFT JOIN LATERAL (
    SELECT public.lease_deposit_refund_mac('phone-proof',
      jsonb_build_array(agreement.id,agreement.renter_id,encode(verified.signature,'hex'))) AS digest,
      right(verified.address,4) AS last4
    FROM public.rent_notice_contact(agreement.renter_id,'sms') AS verified WHERE binding.matches
  ) AS contact ON true
  LEFT JOIN LATERAL (
    SELECT stored.* FROM public.lease_deposit_refund_consents AS stored WHERE stored.statement_id = agreement.id
    ORDER BY stored.confirmed_at DESC,stored.id DESC LIMIT 1
  ) AS consent ON true
  LEFT JOIN LATERAL (
    SELECT reviewed.* FROM public.lease_deposit_refund_sources AS reviewed WHERE reviewed.landlord_id = agreement.landlord_id
    ORDER BY reviewed.verified_at DESC,reviewed.id DESC LIMIT 1
  ) AS source ON true
  LEFT JOIN public.lease_deposit_refund_authorizations AS saved
    ON saved.statement_id = agreement.id AND saved.cancelled_at IS NULL AND saved.expired_at IS NULL
  LEFT JOIN LATERAL (
    SELECT prior.id FROM public.lease_deposit_refund_authorizations AS prior
    WHERE prior.statement_id = agreement.id AND (prior.cancelled_at IS NOT NULL OR prior.expired_at IS NOT NULL)
    ORDER BY coalesce(prior.cancelled_at,prior.expired_at) DESC,prior.id DESC LIMIT 1
  ) AS cancellation ON true
  WHERE agreement.id = p_statement_id AND agreement.status = 'agreed';
$$;

-- Accept an outstanding refund or an exact previously confirmed cash refund.
-- A verified reversal restores the cash leg without touching recorded deductions.
CREATE OR REPLACE FUNCTION public.lease_deposit_deduction_ready(p_statement_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lease_move_out_statements AS agreed
    JOIN public.leases AS lease ON lease.id = agreed.lease_id
    JOIN LATERAL public.lease_move_out_scope(lease.id) AS scope ON true
    LEFT JOIN public.lease_deposit_refund_settlements AS proof ON proof.statement_id = agreed.id
    LEFT JOIN public.payments AS payment ON payment.id = proof.payment_id
    WHERE agreed.id = p_statement_id AND agreed.status = 'agreed' AND agreed.deductions > 0
      AND lease.deposit_deducted = 0
      AND scope.blocked_reason IS NULL
      AND ROW(agreed.landlord_id,agreed.renter_id,agreed.tenant_id,agreed.unit_id,agreed.currency,agreed.ended_on)
        IS NOT DISTINCT FROM ROW(scope.landlord_id,scope.renter_id,scope.tenant_id,scope.unit_id,scope.currency,scope.ended_on)
      AND (
        (scope.held = agreed.held AND (proof.statement_id IS NULL OR payment.status = 'reversed'))
        OR (payment.status = 'confirmed' AND proof.lease_id = agreed.lease_id AND proof.currency = agreed.currency
          AND proof.amount = agreed.return_amount AND scope.held + proof.amount = agreed.held
          AND lease.deposit_refunded = proof.prior_refunded + proof.amount)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_evidence_events AS evidence
        WHERE evidence.statement_id = agreed.id AND evidence.decision = 'review'
          AND (evidence.rationale IS DISTINCT FROM 'provider_reversed' OR NOT evidence.reversal_applied)
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.post_lease_deposit_deductions(p_actor_id uuid,p_statement_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  agreed public.lease_move_out_statements%ROWTYPE;
  posted public.lease_deposit_deductions%ROWTYPE;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  SELECT * INTO agreed FROM public.lease_move_out_statements
  WHERE id = p_statement_id AND landlord_id = p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  PERFORM public.lock_lease_deposit_refund(agreed.id);
  IF NOT EXISTS (
    SELECT 1 FROM public.utility_lease_scope(agreed.lease_id) AS scope
    WHERE ROW(agreed.landlord_id,agreed.renter_id,agreed.tenant_id,agreed.unit_id)
      IS NOT DISTINCT FROM ROW(scope.landlord_id,scope.renter_id,scope.tenant_id,scope.unit_id)
  ) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO posted FROM public.lease_deposit_deductions WHERE statement_id = agreed.id;
  IF FOUND THEN
    RETURN jsonb_build_object('outcome','duplicate','statement_id',agreed.id,'lease_id',agreed.lease_id);
  END IF;
  IF NOT public.lease_deposit_deduction_ready(agreed.id) THEN
    RETURN jsonb_build_object('outcome','changed');
  END IF;

  INSERT INTO public.lease_deposit_deductions(statement_id,lease_id,landlord_id,amount,currency)
  VALUES (agreed.id,agreed.lease_id,p_actor_id,agreed.deductions,agreed.currency);
  UPDATE public.leases SET deposit_deducted = agreed.deductions WHERE id = agreed.lease_id;
  RETURN jsonb_build_object('outcome','posted','statement_id',agreed.id,'lease_id',agreed.lease_id);
END;
$$;


CREATE OR REPLACE FUNCTION public.get_lease_move_out_settlements(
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
  THEN RAISE EXCEPTION 'Choose a valid move-out statement page.' USING ERRCODE = '22023'; END IF;
  IF p_lease_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.utility_lease_scope(p_lease_id) AS scope
    WHERE (p_side = 'landlord' AND scope.landlord_id = p_actor_id)
      OR (p_side = 'tenant' AND scope.renter_id = p_actor_id)) THEN RETURN NULL; END IF;

  WITH scoped AS MATERIALIZED (
    SELECT scope.*,latest.id AS latest_id,
      p_side = 'landlord' AND scope.blocked_reason IS NULL
        AND (latest.id IS NULL OR (latest.status = 'changes_requested' AND latest.version < 25)) AS can_publish
    FROM public.leases AS lease JOIN LATERAL public.lease_move_out_scope(lease.id) AS scope ON true
    LEFT JOIN public.lease_move_out_statements AS latest ON latest.lease_id = lease.id AND latest.status <> 'superseded'
    WHERE (p_lease_id IS NULL OR lease.id = p_lease_id)
      AND (latest.id IS NULL OR ROW(latest.landlord_id,latest.renter_id,latest.tenant_id,latest.unit_id)
        IS NOT DISTINCT FROM ROW(scope.landlord_id,scope.renter_id,scope.tenant_id,scope.unit_id))
      AND ((p_side = 'tenant' AND scope.renter_id = p_actor_id AND latest.id IS NOT NULL)
        OR (p_side = 'landlord' AND scope.landlord_id = p_actor_id
          AND (p_lease_id IS NOT NULL OR latest.id IS NOT NULL OR scope.ended_on IS NOT NULL)))
  ), page AS (
    SELECT scoped.lease_id,coalesce(latest.unit_label,scoped.unit_label) AS unit_label,
      coalesce(CASE WHEN NOT scoped.can_publish THEN latest.ended_on END,scoped.ended_on) AS ended_on,
      scoped.held,scoped.currency,scoped.blocked_reason,scoped.can_publish,
      CASE WHEN p_side = 'landlord' AND scoped.blocked_reason IS NULL THEN scoped.draft_scope END AS draft_scope,
      coalesce(latest.status = 'agreed' AND latest.return_amount > 0 AND (scoped.blocked_reason IS NOT NULL
        OR ROW(latest.held,latest.currency,latest.ended_on) IS DISTINCT FROM
          ROW(scoped.held + coalesce(posted.amount,0),scoped.currency,scoped.ended_on)),false) AS refund_needs_review,
      posted.posted_at AS deductions_posted_at,
      p_side = 'landlord' AND coalesce(public.lease_deposit_deduction_ready(latest.id),false)
        AND posted.statement_id IS NULL AS can_post_deductions,
      public.lease_move_out_payload(latest) AS latest
    FROM scoped LEFT JOIN public.lease_move_out_statements AS latest ON latest.id = scoped.latest_id
    LEFT JOIN public.lease_deposit_deductions AS posted ON posted.statement_id = latest.id
    ORDER BY ended_on DESC NULLS LAST,lease_id DESC LIMIT 25 OFFSET p_offset
  ), history AS (
    SELECT statement.* FROM scoped
    JOIN public.lease_move_out_statements AS statement ON statement.lease_id = scoped.lease_id
      AND ROW(statement.landlord_id,statement.renter_id,statement.tenant_id,statement.unit_id)
        IS NOT DISTINCT FROM ROW(scoped.landlord_id,scoped.renter_id,scoped.tenant_id,scoped.unit_id)
    WHERE p_lease_id IS NOT NULL
    ORDER BY statement.version DESC LIMIT 25
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM scoped),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY ended_on DESC NULLS LAST,lease_id DESC) FROM page),'[]'::jsonb),
    'history',coalesce((SELECT jsonb_agg(public.lease_move_out_payload(history) ORDER BY version DESC) FROM history),'[]'::jsonb))
    INTO result;
  RETURN result;
END;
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
      coalesce(posted.currency,proof.currency,CASE WHEN scope.unit_currency COLLATE "C" ~ '^[A-Z]{3}$' THEN scope.unit_currency END) AS currency,
      CASE WHEN lease.deposit_deducted > 0 AND lease.deposit_deducted + coalesce(lease.deposit_refunded,0) = lease.deposit_amount
        THEN 'settled'
        WHEN lease.deposit_status IN ('held','partially_refunded','refunded') THEN lease.deposit_status
        WHEN activity.needs_review OR (lease.deposit_status = 'pending' AND legacy.exists) THEN 'review'
        WHEN activity.in_progress THEN 'processing' ELSE 'pending' END AS status,
      CASE WHEN lease.deposit_status IN ('held','partially_refunded') THEN
        greatest(lease.deposit_amount-greatest(coalesce(lease.deposit_refunded,0),0)-lease.deposit_deducted,0) ELSE 0 END AS held,
      lease.deposit_deducted AS deducted,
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
    LEFT JOIN public.lease_deposit_deductions AS posted ON posted.lease_id = lease.id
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

REVOKE ALL ON FUNCTION public.guard_lease_deposit_deduction_projection(),
  public.lease_deposit_deduction_ready(uuid),public.post_lease_deposit_deductions(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.post_lease_deposit_deductions(uuid,uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
