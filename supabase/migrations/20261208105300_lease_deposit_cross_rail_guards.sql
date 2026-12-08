-- Preserve neighboring payment rails while preventing a fourth collection
-- flow from claiming the same confirmed receipt or Palpluss transaction.
CREATE OR REPLACE FUNCTION public.utility_transaction_used(p_transaction_id uuid,p_attempt_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.utility_payment_attempts AS attempt
      WHERE attempt.provider_transaction_id = p_transaction_id AND attempt.id IS DISTINCT FROM p_attempt_id)
    OR EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts WHERE provider_transaction_id = p_transaction_id)
    OR EXISTS (SELECT 1 FROM public.booking_payments WHERE palpluss_transaction_id = p_transaction_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_payment_attempts WHERE provider_transaction_id = p_transaction_id);
$$;

CREATE OR REPLACE FUNCTION public.guard_deposit_cross_transaction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  transaction_id uuid;
  prior uuid;
BEGIN
  IF TG_TABLE_NAME = 'booking_payments' THEN
    transaction_id := NEW.palpluss_transaction_id;
    IF TG_OP = 'UPDATE' THEN prior := OLD.palpluss_transaction_id; END IF;
  ELSE
    transaction_id := NEW.provider_transaction_id;
    IF TG_OP = 'UPDATE' THEN prior := OLD.provider_transaction_id; END IF;
  END IF;
  IF transaction_id IS NULL OR transaction_id = prior THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(transaction_id::text,262121026));
  IF EXISTS (SELECT 1 FROM public.lease_deposit_payment_attempts WHERE provider_transaction_id = transaction_id) THEN
    RAISE EXCEPTION 'Palpluss transaction is already associated with a security deposit.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS booking_guard_deposit_cross_transaction ON public.booking_payments;
CREATE TRIGGER booking_guard_deposit_cross_transaction BEFORE INSERT OR UPDATE OF palpluss_transaction_id
  ON public.booking_payments FOR EACH ROW EXECUTE FUNCTION public.guard_deposit_cross_transaction();
DROP TRIGGER IF EXISTS rent_guard_deposit_cross_transaction ON public.tenant_rent_payment_attempts;
CREATE TRIGGER rent_guard_deposit_cross_transaction BEFORE INSERT OR UPDATE OF provider_transaction_id
  ON public.tenant_rent_payment_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_deposit_cross_transaction();

CREATE OR REPLACE FUNCTION public.guard_deposit_cross_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  code text;
  prior text;
BEGIN
  IF TG_TABLE_NAME = 'payments' THEN
    IF NEW.payment_method <> 'mpesa' THEN RETURN NEW; END IF;
    code := public.landlord_rent_receipt(coalesce(NEW.mpesa_receipt,NEW.reference_number));
    IF TG_OP = 'UPDATE' AND OLD.payment_method = 'mpesa' THEN
      prior := public.landlord_rent_receipt(coalesce(OLD.mpesa_receipt,OLD.reference_number));
    END IF;
  ELSE
    code := public.landlord_rent_receipt(NEW.mpesa_receipt_number);
    IF TG_OP = 'UPDATE' THEN prior := public.landlord_rent_receipt(OLD.mpesa_receipt_number); END IF;
  END IF;
  IF code IS NULL OR code = prior THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'payments' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(code,262121049));
  ELSE
    PERFORM pg_advisory_xact_lock(84322,hashtext(code));
  END IF;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE receipt = code) THEN
    RAISE EXCEPTION 'M-Pesa receipt is already associated with a security deposit.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_deposit_cross_receipt ON public.payments;
CREATE TRIGGER guard_deposit_cross_receipt BEFORE INSERT OR UPDATE OF payment_method,mpesa_receipt,reference_number
  ON public.payments FOR EACH ROW EXECUTE FUNCTION public.guard_deposit_cross_receipt();
DROP TRIGGER IF EXISTS guard_deposit_cross_receipt ON public.booking_payments;
CREATE TRIGGER guard_deposit_cross_receipt BEFORE INSERT OR UPDATE OF mpesa_receipt_number
  ON public.booking_payments FOR EACH ROW EXECUTE FUNCTION public.guard_deposit_cross_receipt();
DROP TRIGGER IF EXISTS guard_deposit_cross_receipt ON public.provider_payouts;
CREATE TRIGGER guard_deposit_cross_receipt BEFORE INSERT OR UPDATE OF mpesa_receipt_number
  ON public.provider_payouts FOR EACH ROW EXECUTE FUNCTION public.guard_deposit_cross_receipt();

CREATE OR REPLACE FUNCTION public.guard_lease_deposit_ledger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND to_jsonb(OLD) - ARRAY['notes','updated_at'] = to_jsonb(NEW) - ARRAY['notes','updated_at']
  THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' AND OLD.payment_type IN ('deposit','deposit_refund') THEN
    IF EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE payment_id = OLD.id) THEN
      RAISE EXCEPTION 'Verified security deposit ledger evidence is immutable.' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.payment_type IN ('deposit','deposit_refund')
    AND coalesce(NEW.status,'pending') NOT IN ('failed','reversed') THEN
    -- Serialize new legacy deposit evidence with checkout/settlement under
    -- the lease lock, after the cross-rail receipt guards take their locks.
    PERFORM 1 FROM public.leases WHERE id = NEW.lease_id FOR SHARE;
    IF EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE lease_id = NEW.lease_id) THEN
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
DROP TRIGGER IF EXISTS lease_deposit_guard_ledger ON public.payments;
CREATE TRIGGER lease_deposit_guard_ledger BEFORE INSERT OR UPDATE OR DELETE
  ON public.payments FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_ledger();

CREATE OR REPLACE FUNCTION public.guard_verified_lease_deposit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF ROW(OLD.deposit_amount,OLD.deposit_status,OLD.deposit_refunded) IS DISTINCT FROM
    ROW(NEW.deposit_amount,NEW.deposit_status,NEW.deposit_refunded)
    AND EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE lease_id = OLD.id) THEN
    RAISE EXCEPTION 'Verified security deposit terms require an authorized adjustment.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_verified_lease_deposit ON public.leases;
CREATE TRIGGER guard_verified_lease_deposit BEFORE UPDATE OF deposit_amount,deposit_status,deposit_refunded
  ON public.leases FOR EACH ROW EXECUTE FUNCTION public.guard_verified_lease_deposit();

REVOKE ALL ON FUNCTION public.guard_deposit_cross_transaction(),public.guard_deposit_cross_receipt(),
  public.guard_lease_deposit_ledger(),public.guard_verified_lease_deposit() FROM PUBLIC,anon,authenticated,service_role;
