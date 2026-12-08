-- Verified external evidence is kept apart from both authorization and the
-- accounting mirror. A quarantined event cannot debit the deposit twice.
CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_evidence_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  authorization_id uuid NOT NULL REFERENCES public.lease_deposit_refund_authorizations(id) ON DELETE RESTRICT,
  statement_id uuid NOT NULL REFERENCES public.lease_move_out_statements(id) ON DELETE RESTRICT,
  merchant_id uuid NOT NULL,
  event_id text NOT NULL CHECK (event_id COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'),
  transaction_id uuid NOT NULL,
  wallet_entry_id text NOT NULL CHECK (wallet_entry_id COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'),
  status text NOT NULL CHECK (status IN ('SUCCESS','REVERSED')),
  receipt text NOT NULL CHECK (public.landlord_rent_receipt(receipt) IS NOT DISTINCT FROM receipt),
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  recipient_mac bytea NOT NULL CHECK (octet_length(recipient_mac) = 32),
  decision text NOT NULL CHECK (decision IN ('confirmed','review')),
  rationale text CHECK (rationale IN ('source_changed','authorization_changed','deposit_changed','recipient_changed',
    'identity_conflict','additional_transfer','provider_reversed','reversal_without_payment')),
  reversal_applied boolean NOT NULL DEFAULT false CHECK (NOT reversal_applied OR (status = 'REVERSED' AND rationale = 'provider_reversed')),
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (merchant_id,event_id),
  UNIQUE (merchant_id,wallet_entry_id),
  UNIQUE (authorization_id,transaction_id,status),
  CHECK ((decision = 'review') = (rationale IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_evidence_statement
  ON public.lease_deposit_refund_evidence_events(statement_id,observed_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_pending_identity
  ON public.lease_deposit_refund_evidence_events(transaction_id);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_evidence_receipt
  ON public.lease_deposit_refund_evidence_events(receipt);

CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_settlements (
  statement_id uuid PRIMARY KEY REFERENCES public.lease_move_out_statements(id) ON DELETE RESTRICT,
  authorization_id uuid NOT NULL UNIQUE REFERENCES public.lease_deposit_refund_authorizations(id) ON DELETE RESTRICT,
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  event_row_id uuid NOT NULL UNIQUE REFERENCES public.lease_deposit_refund_evidence_events(id) ON DELETE RESTRICT,
  -- Deferred so only the exact prepared row can pass the existing financial
  -- trigger. Both the receipt and the accounting row must commit together.
  payment_id uuid NOT NULL UNIQUE REFERENCES public.payments(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  transaction_id uuid NOT NULL UNIQUE,
  receipt text NOT NULL UNIQUE CHECK (public.landlord_rent_receipt(receipt) IS NOT DISTINCT FROM receipt),
  amount numeric(12,2) NOT NULL CHECK (amount >= 10 AND amount < 'Infinity'::numeric),
  currency text NOT NULL CHECK (currency = 'KES'),
  prior_refunded numeric(12,2) NOT NULL CHECK (prior_refunded >= 0 AND prior_refunded < 'Infinity'::numeric),
  prior_status text NOT NULL CHECK (prior_status IN ('held','partially_refunded')),
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  paid_on date GENERATED ALWAYS AS ((occurred_at AT TIME ZONE 'Africa/Nairobi')::date) STORED
);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_settlement_lease ON public.lease_deposit_refund_settlements(lease_id);
ALTER TABLE public.lease_deposit_refund_evidence_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_deposit_refund_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_refund_evidence_events,public.lease_deposit_refund_settlements
  FROM PUBLIC,anon,authenticated,service_role;

DROP TRIGGER IF EXISTS guard_lease_deposit_refund_record ON public.lease_deposit_refund_evidence_events;
CREATE TRIGGER guard_lease_deposit_refund_record BEFORE UPDATE OR DELETE ON public.lease_deposit_refund_evidence_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_receipt();
DROP TRIGGER IF EXISTS guard_lease_deposit_refund_record ON public.lease_deposit_refund_settlements;
CREATE TRIGGER guard_lease_deposit_refund_record BEFORE UPDATE OR DELETE ON public.lease_deposit_refund_settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_receipt();

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_reference(p_authorization_id uuid)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = ''
AS $$ SELECT 'DF-' || p_authorization_id::text; $$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_payment_matches(p_payment public.payments)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT p_payment.payment_type = 'deposit_refund' AND p_payment.payment_method = 'mpesa'
    AND p_payment.status = 'confirmed' AND p_payment.auto_matched IS TRUE AND EXISTS (
      SELECT 1 FROM public.lease_deposit_refund_settlements AS proof WHERE proof.payment_id = p_payment.id
        AND proof.lease_id = p_payment.lease_id AND proof.receipt = p_payment.mpesa_receipt
        AND proof.paid_on = p_payment.payment_date AND proof.occurred_at = p_payment.confirmed_at
        AND proof.amount = p_payment.amount AND public.lease_deposit_refund_reference(proof.authorization_id) = p_payment.reference_number);
$$;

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
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE payment_id = OLD.id)) THEN
    RAISE EXCEPTION 'Verified security deposit ledger evidence is immutable.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.payment_type IN ('deposit','deposit_refund')
    AND coalesce(NEW.status,'pending') NOT IN ('failed','reversed') THEN
    PERFORM 1 FROM public.leases WHERE id = NEW.lease_id FOR SHARE;
    IF TG_OP = 'INSERT' AND public.lease_deposit_refund_payment_matches(NEW) THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE lease_id = NEW.lease_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE lease_id = NEW.lease_id) THEN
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
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE lease_id = OLD.id) THEN
    RAISE EXCEPTION 'Verified security deposit terms require an authorized adjustment.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_refund_cross_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  code text;
  prior_code text;
  candidate_transaction uuid;
  prior_transaction_id uuid;
BEGIN
  IF TG_ARGV[0] = 'transaction' THEN
    IF TG_TABLE_NAME = 'booking_payments' THEN
      candidate_transaction := NEW.palpluss_transaction_id;
      IF TG_OP = 'UPDATE' THEN prior_transaction_id := OLD.palpluss_transaction_id; END IF;
    ELSE
      candidate_transaction := NEW.provider_transaction_id;
      IF TG_OP = 'UPDATE' THEN prior_transaction_id := OLD.provider_transaction_id; END IF;
    END IF;
    IF candidate_transaction IS NULL OR candidate_transaction = prior_transaction_id THEN RETURN NEW; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(candidate_transaction::text,262121026));
    IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS event
        WHERE event.transaction_id = candidate_transaction) THEN
      RAISE EXCEPTION 'Payment transaction belongs to independently observed refund evidence.' USING ERRCODE = '23505';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'payments' THEN
    IF NEW.payment_method <> 'mpesa' THEN RETURN NEW; END IF;
    code := public.landlord_rent_receipt(coalesce(NEW.mpesa_receipt,NEW.reference_number));
    IF TG_OP = 'UPDATE' AND OLD.payment_method = 'mpesa' THEN
      prior_code := public.landlord_rent_receipt(coalesce(OLD.mpesa_receipt,OLD.reference_number));
    END IF;
  ELSE
    code := public.landlord_rent_receipt(NEW.mpesa_receipt_number);
    IF TG_OP = 'UPDATE' THEN prior_code := public.landlord_rent_receipt(OLD.mpesa_receipt_number); END IF;
  END IF;
  IF code IS NULL OR code = prior_code THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'payments' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(code,262121049));
    IF TG_OP = 'INSERT' AND public.lease_deposit_refund_payment_matches(NEW) THEN RETURN NEW; END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(84322,hashtext(code));
  END IF;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE receipt = code) THEN
    RAISE EXCEPTION 'M-Pesa receipt belongs to independently observed refund evidence.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_refund_cross_receipt ON public.payments;
CREATE TRIGGER guard_refund_cross_receipt BEFORE INSERT OR UPDATE OF payment_method,mpesa_receipt,reference_number
  ON public.payments FOR EACH ROW EXECUTE FUNCTION public.guard_refund_cross_identity('receipt');
DROP TRIGGER IF EXISTS guard_refund_cross_receipt ON public.booking_payments;
CREATE TRIGGER guard_refund_cross_receipt BEFORE INSERT OR UPDATE OF mpesa_receipt_number
  ON public.booking_payments FOR EACH ROW EXECUTE FUNCTION public.guard_refund_cross_identity('receipt');
DROP TRIGGER IF EXISTS guard_refund_cross_receipt ON public.provider_payouts;
CREATE TRIGGER guard_refund_cross_receipt BEFORE INSERT OR UPDATE OF mpesa_receipt_number
  ON public.provider_payouts FOR EACH ROW EXECUTE FUNCTION public.guard_refund_cross_identity('receipt');
DROP TRIGGER IF EXISTS guard_refund_cross_transaction ON public.booking_payments;
CREATE TRIGGER guard_refund_cross_transaction BEFORE INSERT OR UPDATE OF palpluss_transaction_id
  ON public.booking_payments FOR EACH ROW EXECUTE FUNCTION public.guard_refund_cross_identity('transaction');
DROP TRIGGER IF EXISTS guard_refund_cross_transaction ON public.tenant_rent_payment_attempts;
CREATE TRIGGER guard_refund_cross_transaction BEFORE INSERT OR UPDATE OF provider_transaction_id
  ON public.tenant_rent_payment_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_refund_cross_identity('transaction');
DROP TRIGGER IF EXISTS guard_refund_cross_transaction ON public.utility_payment_attempts;
CREATE TRIGGER guard_refund_cross_transaction BEFORE INSERT OR UPDATE OF provider_transaction_id
  ON public.utility_payment_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_refund_cross_identity('transaction');
DROP TRIGGER IF EXISTS guard_refund_cross_transaction ON public.lease_deposit_payment_attempts;
CREATE TRIGGER guard_refund_cross_transaction BEFORE INSERT OR UPDATE OF provider_transaction_id
  ON public.lease_deposit_payment_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_refund_cross_identity('transaction');

REVOKE ALL ON FUNCTION public.lease_deposit_refund_reference(uuid),
  public.lease_deposit_refund_payment_matches(public.payments),public.guard_refund_cross_identity()
  FROM PUBLIC,anon,authenticated,service_role;
