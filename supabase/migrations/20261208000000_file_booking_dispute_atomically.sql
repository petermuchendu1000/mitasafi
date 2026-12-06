-- The customer-facing server authenticates the caller and passes their UUID.
-- Booking-first locking also serializes with the admin review workflow.
CREATE OR REPLACE FUNCTION public.file_booking_dispute(
  p_booking_id uuid,
  p_customer_id uuid,
  p_dispute_id uuid,
  p_dispute_type text,
  p_description text,
  p_desired_resolution text,
  p_evidence_paths text[] DEFAULT ARRAY[]::text[]
)
RETURNS TABLE (outcome text, dispute_id uuid, provider_id uuid, service_id uuid)
-- Existing booking triggers resolve the state machine and audit tables in public.
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  target_booking public.bookings%ROWTYPE;
  existing_id uuid;
  new_booking_status public.booking_status;
  evidence_paths text[] := COALESCE(p_evidence_paths, ARRAY[]::text[]);
  description text := btrim(p_description);
  evidence_prefix text := p_customer_id::text || '/' || p_booking_id::text || '/';
BEGIN
  SELECT * INTO target_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR p_customer_id IS NULL OR target_booking.customer_id IS DISTINCT FROM p_customer_id THEN
    RETURN QUERY SELECT 'not-found'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  SELECT dispute.id INTO existing_id FROM public.booking_disputes AS dispute
  WHERE dispute.booking_id = p_booking_id
    AND ((dispute.id = p_dispute_id AND dispute.reported_by = p_customer_id)
      OR dispute.status IN ('open', 'investigating'))
  ORDER BY (dispute.id = p_dispute_id) DESC NULLS LAST, dispute.created_at DESC NULLS LAST, dispute.id
  LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT 'existing'::text, existing_id, target_booking.provider_id, target_booking.service_id;
    RETURN;
  END IF;

  IF target_booking.status IS NULL OR target_booking.status NOT IN (
    'completed', 'customer_confirmed', 'payment_pending', 'payment_failed', 'resolved'
  ) THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  IF p_dispute_id IS NULL OR p_dispute_type IS NULL
    OR p_dispute_type NOT IN ('quality', 'pricing', 'damage', 'safety', 'no_show', 'cancellation')
    OR description IS NULL OR char_length(description) NOT BETWEEN 20 AND 2000
    OR p_desired_resolution IS NULL
    OR p_desired_resolution NOT IN ('full_refund', 'partial_refund', 'redo_service', 'provider_apology', 'other')
  THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  IF cardinality(evidence_paths) > 10
    OR cardinality(evidence_paths) <> (SELECT count(DISTINCT path) FROM unnest(evidence_paths) AS file(path))
    OR EXISTS (
      SELECT 1 FROM unnest(evidence_paths) AS file(path)
      WHERE NOT file.path ~ ('^' || evidence_prefix ||
        '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpeg|png|webp)$')
        OR NOT EXISTS (
          SELECT 1 FROM storage.objects AS object
          WHERE object.bucket_id = 'dispute-evidence' AND object.name = file.path
        )
    )
  THEN
    RETURN QUERY SELECT 'invalid-evidence'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  PERFORM set_config('app.current_user_id', p_customer_id::text, true);
  PERFORM set_config('app.current_user_role', 'customer', true);

  INSERT INTO public.booking_disputes (
    id, booking_id, reported_by, reported_by_role, dispute_type, description,
    desired_resolution, evidence_urls, booking_status_before_dispute
  )
  VALUES (
    p_dispute_id, p_booking_id, p_customer_id, 'customer', p_dispute_type, description,
    p_desired_resolution,
    CASE WHEN cardinality(evidence_paths) > 0 THEN to_jsonb(evidence_paths) END,
    target_booking.status
  );

  UPDATE public.bookings SET status = 'disputed'
  WHERE id = p_booking_id RETURNING status INTO new_booking_status;
  IF new_booking_status IS DISTINCT FROM 'disputed' THEN
    RAISE EXCEPTION 'Booking could not transition to disputed.';
  END IF;

  RETURN QUERY SELECT 'filed'::text, p_dispute_id, target_booking.provider_id, target_booking.service_id;
END;
$$;

REVOKE ALL ON FUNCTION public.file_booking_dispute(uuid, uuid, uuid, text, text, text, text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_booking_dispute(uuid, uuid, uuid, text, text, text, text[])
  TO service_role;

-- The filing server supplies the actor, controls object names and validates images.
REVOKE INSERT ON public.booking_disputes FROM anon, authenticated;
DROP POLICY IF EXISTS disputes_insert_reporter ON public.booking_disputes;
DROP POLICY IF EXISTS dispute_evidence_owner_insert ON storage.objects;
