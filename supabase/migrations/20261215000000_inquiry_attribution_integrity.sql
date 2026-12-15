-- An inquiry says who sent it and who it is for. Until now the sender chose
-- both. The insert policy was WITH CHECK (true), every column was writable by
-- anon, and there was no BEFORE INSERT trigger, so an unauthenticated caller
-- holding the public key could file a lead naming any landlord, attribute it
-- to any account, and write the landlord's own private notes on it. The named
-- landlord was then notified by on_inquiry_created, and the named account saw
-- the lead among the ones it had supposedly sent.
--
-- The shape of the answer is the one rental_applications already uses: the
-- visitor writes the lead, the database writes the attribution.

-- -----------------------------------------------------------------------------
-- 1. Privileges. A column-level GRANT is inert while the table-level grant is
--    held, so the table grant goes first and the lead fields come back by name.
--    service_role keeps its table grant: the server writes user_id for a signed
--    -in visitor, and the trigger cannot read a cookie.
-- -----------------------------------------------------------------------------
REVOKE INSERT ON public.inquiries FROM PUBLIC, anon, authenticated;

GRANT INSERT (
  listing_id, name, email, phone, message,
  request_viewing, preferred_viewing_time, preferred_viewing_day, source
) ON public.inquiries TO anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Attribution is derived, never accepted. SECURITY DEFINER because the
--    listing lookup has to succeed for an anonymous visitor, whose own reach
--    into public.listings is not this trigger's business.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.inquiry_before_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_landlord uuid;
  v_status   text;
  v_caller   uuid := (SELECT auth.uid());
BEGIN
  SELECT advert.landlord_id, advert.status
    INTO v_landlord, v_status
    FROM public.listings AS advert
   WHERE advert.id = NEW.listing_id;

  IF v_landlord IS NULL THEN
    RAISE EXCEPTION 'listing not found' USING ERRCODE = 'P0002';
  END IF;

  -- A draft, paused, rented, expired or archived listing takes no leads.
  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'this listing is not accepting inquiries'
      USING ERRCODE = 'P0001';
  END IF;

  NEW.landlord_id := v_landlord;

  -- A signed-in visitor is recorded as themselves. An anonymous one is
  -- recorded as nobody, which is what user_id being nullable is for. Neither
  -- can name a third party. The server, which holds no JWT, keeps what it
  -- supplies, and it reads that from the session rather than the request body.
  IF v_caller IS NOT NULL THEN
    NEW.user_id := v_caller;
  END IF;

  IF NEW.user_id = v_landlord THEN
    RAISE EXCEPTION 'you cannot inquire on your own listing'
      USING ERRCODE = 'P0001';
  END IF;

  NEW.status         := 'new';
  NEW.landlord_notes := NULL;

  -- The timestamps are deliberately left alone. A visitor cannot write them,
  -- the grant above sees to that, and the column defaults cover the ordinary
  -- insert. Forcing them here would also overwrite the dated rows that the
  -- service role writes on purpose, which is how the analytics fixtures build
  -- a history to count.

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.inquiry_before_insert()
FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS inquiries_bi ON public.inquiries;
CREATE TRIGGER inquiries_bi
  BEFORE INSERT ON public.inquiries
  FOR EACH ROW EXECUTE FUNCTION public.inquiry_before_insert();

-- -----------------------------------------------------------------------------
-- 3. The insert policy now states something. The trigger has already set both
--    of these by the time the check runs, so this holds only if the trigger is
--    still in place and still doing its job.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Anyone can create inquiries" ON public.inquiries;
CREATE POLICY "Anyone can create inquiries" ON public.inquiries
  FOR INSERT TO PUBLIC
  WITH CHECK (status = 'new' AND landlord_notes IS NULL);

NOTIFY pgrst, 'reload schema';
