-- Find My Home: native rent/buy discovery, sale listings and team leads.
--
-- Apply only after repository main through 20261212013500. The guard below
-- deliberately stops this file from being applied alone to a drifted backend.
-- Existing listings and alerts remain rentals. Sale rows use sale_price and
-- keep legacy rent_amount at zero so old rental arithmetic cannot price a sale.
-- Archived remains non-public; marking sold is an application status change,
-- not a new public status.

DO $preflight$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='listings' AND column_name='has_tour')
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='search_alerts' AND column_name='enrollment_digest')
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='search_alerts' AND column_name='browse_filters')
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='public_contact_submissions' AND column_name='review_outcome')
    OR NOT EXISTS (SELECT 1 FROM information_schema.tables
      WHERE table_schema='public' AND table_name='listing_waitlist_delivery')
    OR NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='admin_audit_live_profile')
    OR NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='account_export_customer')
    OR NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='account_export_checked')
  THEN
    RAISE EXCEPTION 'Find My Home requires repository main through 20261212013500. Apply the pending migrations first; this backend has drifted.'
      USING ERRCODE = '55000';
  END IF;
END
$preflight$;

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS intent text NOT NULL DEFAULT 'rent',
  ADD COLUMN IF NOT EXISTS sale_price numeric(14,2);

ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS listings_intent_check;
ALTER TABLE public.listings ADD CONSTRAINT listings_intent_check
  CHECK (intent IN ('rent', 'sale'));
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS listings_intent_price_check;
ALTER TABLE public.listings ADD CONSTRAINT listings_intent_price_check CHECK (
  (intent = 'rent' AND sale_price IS NULL)
  OR
  (intent = 'sale' AND rent_amount = 0
    AND (sale_price IS NULL OR sale_price > 0)
    AND (status NOT IN ('active','paused','rented') OR sale_price > 0))
);
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS listings_residential_land_intent_check;
ALTER TABLE public.listings ADD CONSTRAINT listings_residential_land_intent_check CHECK (
  property_type <> 'land' OR coalesce(listing_category,'residential') = 'commercial'
  OR (intent = 'sale' AND bedrooms = 0 AND bathrooms = 0)
);

CREATE INDEX IF NOT EXISTS listings_intent_browse_idx
  ON public.listings (intent, status, published_at DESC NULLS LAST)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS listings_sale_price_browse_idx
  ON public.listings (sale_price, published_at DESC NULLS LAST)
  WHERE status = 'active' AND intent = 'sale';

-- Derive legacy rental fields on intent changes. This trigger is additional to
-- enforce_listing_tour; it does not replace or weaken the tour/privacy gate.
CREATE OR REPLACE FUNCTION public.enforce_listing_intent()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NEW.intent = 'sale' THEN
    NEW.rent_amount := 0;
    NEW.deposit_months := NULL;
    NEW.deposit_amount := NULL;
    NEW.service_charge := NULL;
    NEW.rent_negotiable := false;
    NEW.rent_includes := '{}'::text[];
    NEW.payment_methods := '{}'::text[];
  ELSE
    NEW.sale_price := NULL;
  END IF;

  IF NEW.property_type = 'land' AND NEW.listing_category IS DISTINCT FROM 'commercial' THEN
    NEW.bedrooms := 0;
    NEW.bathrooms := 0;
    NEW.floor_level := NULL;
    NEW.total_floors := NULL;
    NEW.year_built := NULL;
    NEW.furnishing := 'unfurnished';
    NEW.parking := 'none';
    NEW.parking_spaces := 0;
  END IF;

  IF NEW.intent = 'sale' AND NEW.status IN ('active','paused','rented')
    AND (NEW.sale_price IS NULL OR NEW.sale_price <= 0) THEN
    RAISE EXCEPTION 'Add a positive sale price before publishing this property.'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_listing_intent() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS enforce_listing_intent ON public.listings;
CREATE TRIGGER enforce_listing_intent
  BEFORE INSERT OR UPDATE ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_listing_intent();

GRANT SELECT (intent, sale_price) ON public.listings TO anon, authenticated;
GRANT INSERT (intent, sale_price), UPDATE (intent, sale_price)
  ON public.listings TO authenticated;

-- Rental applications and both legacy inquiry tables are closed to sale rows
-- at the database boundary, not merely hidden in the browser. UPDATE OF listing_id
-- also stops a privileged writer from repointing an existing rental lead to a
-- sale or inactive row; ordinary status and response updates remain available.
CREATE OR REPLACE FUNCTION public.enforce_rental_listing_engagement()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_intent text;
  v_status text;
BEGIN
  SELECT listing.intent, listing.status INTO v_intent, v_status
    FROM public.listings listing WHERE listing.id = NEW.listing_id;
  IF NOT FOUND OR v_intent <> 'rent' OR v_status <> 'active' THEN
    RAISE EXCEPTION 'This listing does not accept rental inquiries.'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_rental_listing_engagement() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS rental_applications_intent_guard ON public.rental_applications;
CREATE TRIGGER rental_applications_intent_guard
  BEFORE INSERT OR UPDATE OF listing_id ON public.rental_applications
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rental_listing_engagement();
DROP TRIGGER IF EXISTS inquiries_intent_guard ON public.inquiries;
CREATE TRIGGER inquiries_intent_guard
  BEFORE INSERT OR UPDATE OF listing_id ON public.inquiries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rental_listing_engagement();
DROP TRIGGER IF EXISTS listing_inquiries_intent_guard ON public.listing_inquiries;
CREATE TRIGGER listing_inquiries_intent_guard
  BEFORE INSERT OR UPDATE OF listing_id ON public.listing_inquiries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rental_listing_engagement();

-- A waitlist is for an unavailable RENTAL becoming active again. Do not reject
-- inactive rentals: that is the legitimate waitlist case. Sale interest uses
-- the private team-lead flow instead, including when an old client posts
-- directly to the waitlist table.
CREATE OR REPLACE FUNCTION public.enforce_rental_waitlist_listing()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_intent text;
BEGIN
  SELECT listing.intent INTO v_intent
    FROM public.listings listing WHERE listing.id = NEW.listing_id;
  IF NOT FOUND OR v_intent <> 'rent' THEN
    RAISE EXCEPTION 'Waitlists are only available for rental properties.'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_rental_waitlist_listing() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS listing_waitlist_intent_guard ON public.listing_waitlist;
CREATE TRIGGER listing_waitlist_intent_guard
  BEFORE INSERT OR UPDATE OF listing_id ON public.listing_waitlist
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rental_waitlist_listing();

CREATE OR REPLACE FUNCTION public.notify_waitlist_on_listing_active()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active' AND NEW.intent = 'rent' THEN
    UPDATE public.listing_waitlist SET last_public_activation_at = transaction_timestamp()
    WHERE listing_id = NEW.id AND cycle_id IS NOT NULL AND is_active IS TRUE AND email_confirmed_at IS NULL;
    PERFORM public.enqueue_listing_waitlist_availability(NEW.id, NULL, NEW.title, transaction_timestamp());
  ELSIF OLD.status = 'active' AND NEW.status IS DISTINCT FROM 'active' THEN
    UPDATE public.listing_waitlist_delivery AS job
      SET status = CASE WHEN job.dispatch_unresolved THEN 'review' ELSE 'cancelled' END,
        due_at = NULL, lease_token = NULL
    FROM public.listing_waitlist AS entry
    WHERE entry.listing_id = NEW.id AND entry.id = job.entry_id AND entry.cycle_id = job.cycle_id
      AND job.kind IN ('available_email', 'available_in_app') AND job.status IN ('queued', 'leased');
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_listing_waitlist(
  p_listing_id uuid, p_email text, p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_email text := nullif(lower(btrim(p_email) COLLATE "C"), '');
  v_listing public.listings%ROWTYPE;
  v_entry public.listing_waitlist%ROWTYPE;
  v_existing boolean;
  v_proved boolean := false;
  v_now timestamptz;
  v_title text;
BEGIN
  IF p_listing_id IS NULL OR v_email IS NULL OR char_length(v_email) > 254
    OR v_email COLLATE "C" !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    OR v_email ~ '[[:cntrl:]]' THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  SELECT * INTO v_listing FROM public.listings WHERE id = p_listing_id FOR UPDATE;
  IF NOT FOUND OR v_listing.intent <> 'rent' OR v_listing.status IS NULL OR v_listing.status NOT IN ('active', 'paused', 'rented')
    OR v_listing.landlord_id = p_actor_id THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF v_listing.status = 'active' THEN RETURN jsonb_build_object('status', 'available'); END IF;

  IF p_actor_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('mitasafi:listing-waitlist:owner'), hashtext(p_actor_id::text));
    IF NOT public.rent_notice_actor_active(p_actor_id) THEN
      RETURN jsonb_build_object('status', 'unavailable');
    END IF;
    v_proved := EXISTS (SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'email') AS contact
      WHERE lower(contact.address COLLATE "C") = v_email);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('mitasafi:listing-waitlist:recipient'), hashtext(v_email));
  v_now := clock_timestamp();

  -- A signed-in renter has one active waitlist entry per listing. An older,
  -- untrusted entry was never allowed to establish the account association.
  IF p_actor_id IS NOT NULL THEN
    SELECT * INTO v_entry FROM public.listing_waitlist
    WHERE listing_id = p_listing_id AND user_id = p_actor_id AND cycle_id IS NOT NULL
      AND is_active IS TRUE AND notified_at IS NULL AND email IS DISTINCT FROM v_email
    ORDER BY created_at DESC NULLS LAST, id LIMIT 1;
    IF FOUND THEN RETURN jsonb_build_object('status',
      CASE WHEN v_entry.email_confirmed_at IS NULL THEN 'confirmation_needed' ELSE 'waiting' END); END IF;
  END IF;

  SELECT * INTO v_entry FROM public.listing_waitlist
  WHERE listing_id = p_listing_id AND email = v_email FOR UPDATE;
  v_existing := FOUND;
  IF v_existing AND v_entry.cycle_id IS NOT NULL AND v_entry.is_active IS TRUE
    AND v_entry.notified_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.listing_waitlist_delivery AS job
      WHERE job.entry_id = v_entry.id AND job.cycle_id = v_entry.cycle_id
        AND job.kind = 'available_email' AND job.status IN ('failed', 'review')) THEN
    -- An account that proved this address can adopt a guest's subscription.
    -- Nobody else can take ownership or discover the subscription's status.
    IF p_actor_id IS DISTINCT FROM v_entry.user_id
      AND NOT (v_proved AND v_entry.user_id IS NULL) THEN
      RETURN jsonb_build_object('status', 'confirmation_needed');
    END IF;
    IF v_proved THEN
      UPDATE public.listing_waitlist SET email_confirmed_at = coalesce(email_confirmed_at, v_now), user_id = p_actor_id
      WHERE id = v_entry.id;
      UPDATE public.listing_waitlist_delivery SET status = 'cancelled', lease_token = NULL, due_at = NULL
      WHERE entry_id = v_entry.id AND cycle_id = v_entry.cycle_id AND kind = 'confirmation'
        AND status IN ('queued', 'leased');
      RETURN jsonb_build_object('status', 'waiting');
    END IF;
    IF v_entry.email_confirmed_at IS NOT NULL THEN
      RETURN jsonb_build_object('status', CASE WHEN p_actor_id IS NULL THEN 'confirmation_needed' ELSE 'waiting' END);
    END IF;
  ELSE
    IF v_existing AND v_entry.cycle_id IS NOT NULL AND v_entry.user_id IS NOT NULL
      AND p_actor_id IS DISTINCT FROM v_entry.user_id THEN
      RETURN jsonb_build_object('status', 'confirmation_needed');
    END IF;
    IF (p_actor_id IS NOT NULL AND (SELECT count(*) FROM public.listing_waitlist
      WHERE user_id = p_actor_id AND cycle_id IS NOT NULL AND is_active IS TRUE) >= 20)
      OR (p_actor_id IS NULL AND (SELECT count(*) FROM public.listing_waitlist
        WHERE email = v_email AND cycle_id IS NOT NULL AND is_active IS TRUE
          AND (email_confirmed_at IS NOT NULL OR created_at > v_now - interval '24 hours')) >= 5)
    THEN RETURN jsonb_build_object('status', 'rate_limited'); END IF;

    INSERT INTO public.listing_waitlist (listing_id, user_id, email, notify_email, notify_sms,
      is_active, created_at, cycle_id, email_confirmed_at)
    VALUES (p_listing_id, p_actor_id, v_email, true, false, true, v_now, gen_random_uuid(),
      CASE WHEN v_proved THEN v_now END)
    ON CONFLICT (listing_id, email) DO UPDATE SET user_id = excluded.user_id, phone = NULL, name = NULL,
      notify_email = true, notify_sms = false, is_active = true, created_at = excluded.created_at,
      notified_at = NULL, cycle_id = excluded.cycle_id, email_confirmed_at = excluded.email_confirmed_at,
      last_public_activation_at = NULL
    RETURNING * INTO v_entry;
    IF v_proved THEN RETURN jsonb_build_object('status', 'waiting'); END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.listing_waitlist
      WHERE email = v_email AND confirmation_requested_at > v_now - interval '15 minutes')
    AND NOT EXISTS (SELECT 1 FROM public.listing_waitlist_delivery AS job WHERE job.entry_id = v_entry.id
      AND job.cycle_id = v_entry.cycle_id AND job.kind = 'confirmation'
      AND job.status IN ('queued', 'leased', 'sending')) THEN
    v_title := coalesce(nullif(left(btrim(regexp_replace(v_listing.title, '[[:cntrl:]]', ' ', 'g')), 150), ''), 'This rental');
    UPDATE public.listing_waitlist SET confirmation_requested_at = v_now WHERE id = v_entry.id;
    INSERT INTO public.listing_waitlist_delivery (entry_id, cycle_id, kind, listing_title,
      activation_at, status, due_at, created_at, expires_at)
    VALUES (v_entry.id, v_entry.cycle_id, 'confirmation', v_title, v_now, 'queued', v_now,
      v_now, v_now + interval '23 hours');
  END IF;
  RETURN jsonb_build_object('status', 'confirmation_needed');
END;
$$;

-- If an existing rental is reclassified as a sale, stale waitlist entries must
-- not fire later. Reclassification back to rent does not reactivate them.
CREATE OR REPLACE FUNCTION public.deactivate_sale_waitlist()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.intent = 'sale' AND OLD.intent IS DISTINCT FROM 'sale' THEN
    UPDATE public.listing_waitlist entry
    SET is_active = false, notified_at = coalesce(entry.notified_at, now())
    WHERE entry.listing_id = NEW.id AND entry.is_active = true;

    -- Cancel unsent confirmation/availability work and quarantine anything
    -- already handed to a provider. Its finish RPC will now report stale
    -- instead of delivering a rental message for a sale listing.
    UPDATE public.listing_waitlist_delivery job
    SET status = CASE WHEN job.status = 'sending' OR job.dispatch_unresolved
      THEN 'review' ELSE 'cancelled' END,
      due_at = NULL, lease_token = NULL
    FROM public.listing_waitlist entry
    WHERE entry.listing_id = NEW.id AND entry.id = job.entry_id
      AND job.status IN ('queued','leased','sending');
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.deactivate_sale_waitlist() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS listings_sale_waitlist_guard ON public.listings;
CREATE TRIGGER listings_sale_waitlist_guard
  AFTER UPDATE OF intent ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.deactivate_sale_waitlist();

-- Alerts keep their existing verification, locking and delivery behavior.
ALTER TABLE public.search_alerts
  ADD COLUMN IF NOT EXISTS intent text NOT NULL DEFAULT 'rent',
  ALTER COLUMN price_min TYPE numeric(14,2),
  ALTER COLUMN price_max TYPE numeric(14,2);
ALTER TABLE public.search_alerts DROP CONSTRAINT IF EXISTS search_alerts_intent_check;
ALTER TABLE public.search_alerts ADD CONSTRAINT search_alerts_intent_check
  CHECK (intent IN ('rent','sale'));
GRANT SELECT (intent) ON public.search_alerts TO authenticated;
CREATE INDEX IF NOT EXISTS search_alerts_intent_active_idx
  ON public.search_alerts (intent, frequency, id)
  WHERE is_active = true;

-- Private team-lead store. No client role receives table privileges or RLS
-- policies. Submission and every admin operation use the RPCs below.
CREATE TABLE IF NOT EXISTS public.home_journey_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_type text NOT NULL CHECK (lead_type IN ('search','property')),
  intent text NOT NULL CHECK (intent IN ('rent','sale')),
  listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  name text NOT NULL,
  email text,
  phone text,
  criteria jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(criteria) = 'object' AND octet_length(criteria::text) <= 12000),
  message text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','closed')),
  admin_notes text,
  created_at timestamptz NOT NULL DEFAULT now() CHECK (isfinite(created_at)),
  updated_at timestamptz NOT NULL DEFAULT now() CHECK (isfinite(updated_at)),
  CHECK (email IS NOT NULL OR phone IS NOT NULL),
  CHECK (char_length(name) BETWEEN 2 AND 120),
  CHECK (email IS NULL OR char_length(email) <= 254),
  CHECK (phone IS NULL OR char_length(phone) <= 32),
  CHECK (message IS NULL OR char_length(message) <= 2000),
  CHECK (admin_notes IS NULL OR char_length(admin_notes) <= 4000),
  CHECK ((lead_type = 'property' AND listing_id IS NOT NULL AND intent = 'sale')
    OR (lead_type = 'search' AND listing_id IS NULL))
);
ALTER TABLE public.home_journey_leads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.home_journey_leads FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS home_journey_leads_queue_idx
  ON public.home_journey_leads (status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS home_journey_leads_listing_idx
  ON public.home_journey_leads (listing_id) WHERE listing_id IS NOT NULL;

-- Canonicalize contact keys before locking or counting them. Kenyan local
-- formats are accepted; other international numbers need + or 00 so a bare
-- national number is never guessed to be a country-code number.
CREATE OR REPLACE FUNCTION public.home_journey_canonical_phone(p_phone text)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH input AS (
    SELECT btrim(p_phone) AS phone,
      regexp_replace(btrim(p_phone), '[ ()-]', '', 'g') AS compact
  ), raw AS (
    SELECT phone, compact,
      CASE WHEN left(compact, 1) = '+' THEN substr(compact, 2) ELSE compact END AS digits
    FROM input
  ), normalized AS (
    SELECT phone, compact, digits,
      CASE
        WHEN digits ~ '^00' THEN substr(digits, 3)
        WHEN digits ~ '^0[17][0-9]{8}$' OR digits ~ '^[17][0-9]{8}$'
          THEN '254' || right(digits, 9)
        ELSE digits
      END AS canonical_digits
    FROM raw
  )
  SELECT CASE
    WHEN phone IS NULL OR char_length(phone) > 32
      OR phone !~ '^\+?[0-9][0-9 ()-]{7,30}$' THEN NULL
    WHEN compact !~ '^\+?[0-9]+$' THEN NULL
    WHEN left(compact, 1) = '+' AND digits ~ '^00' THEN NULL
    WHEN digits !~ '^00'
      AND NOT (digits ~ '^0[17][0-9]{8}$' OR digits ~ '^[17][0-9]{8}$'
        OR digits ~ '^254[17][0-9]{8}$')
      AND left(compact, 1) <> '+' THEN NULL
    WHEN canonical_digits !~ '^[0-9]{8,15}$' OR left(canonical_digits, 1) = '0' THEN NULL
    ELSE '+' || canonical_digits
  END
  FROM normalized;
$$;
REVOKE ALL ON FUNCTION public.home_journey_canonical_phone(text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_home_journey_lead(p_lead jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_type text := p_lead->>'lead_type';
  v_intent text := coalesce(p_lead->>'intent', 'rent');
  v_listing_text text := p_lead->>'listing_id';
  v_listing uuid;
  v_name text := nullif(btrim(p_lead->>'name'), '');
  v_email text := nullif(lower(btrim(p_lead->>'email') COLLATE "C"), '');
  v_phone text := nullif(btrim(p_lead->>'phone'), '');
  v_message text := nullif(btrim(p_lead->>'message'), '');
  v_criteria jsonb := coalesce(p_lead->'criteria', '{}'::jsonb);
  v_listing_intent text;
  v_listing_status text;
  v_now timestamptz := clock_timestamp();
  v_id uuid;
BEGIN
  IF coalesce(jsonb_typeof(p_lead), '') <> 'object'
    OR octet_length(p_lead::text) > 16384
    OR v_type IS NULL OR v_type NOT IN ('search','property')
    OR v_intent IS NULL OR v_intent NOT IN ('rent','sale')
    OR jsonb_typeof(v_criteria) <> 'object'
    OR octet_length(v_criteria::text) > 12000
    OR coalesce(v_criteria->>'intent', v_intent) <> v_intent
    OR v_name IS NULL OR char_length(v_name) NOT BETWEEN 2 AND 120 OR v_name ~ '[[:cntrl:]]'
    OR (v_email IS NULL AND v_phone IS NULL)
    OR (v_email IS NOT NULL AND (char_length(v_email) > 254
      OR v_email COLLATE "C" !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR v_email ~ '[[:cntrl:]]'))
    OR (v_phone IS NOT NULL AND (char_length(v_phone) > 32 OR v_phone !~ '^\+?[0-9][0-9 ()-]{7,30}$'))
    OR char_length(v_message) > 2000
    OR coalesce(jsonb_typeof(p_lead->'name'), 'null') NOT IN ('string','null')
    OR coalesce(jsonb_typeof(p_lead->'email'), 'null') NOT IN ('string','null')
    OR coalesce(jsonb_typeof(p_lead->'phone'), 'null') NOT IN ('string','null')
    OR coalesce(jsonb_typeof(p_lead->'message'), 'null') NOT IN ('string','null')
    OR coalesce(jsonb_typeof(p_lead->'listing_id'), 'null') NOT IN ('string','null')
  THEN RETURN jsonb_build_object('status','invalid'); END IF;

  IF v_phone IS NOT NULL THEN
    v_phone := public.home_journey_canonical_phone(v_phone);
    IF v_phone IS NULL THEN RETURN jsonb_build_object('status','invalid'); END IF;
  END IF;

  v_listing := v_listing_text::uuid;
  IF v_type = 'property' THEN
    IF v_listing IS NULL OR v_intent <> 'sale' THEN
      RETURN jsonb_build_object('status','invalid');
    END IF;
    SELECT listing.intent, listing.status INTO v_listing_intent, v_listing_status
      FROM public.listings listing WHERE listing.id = v_listing;
    IF NOT FOUND OR v_listing_intent <> 'sale' OR v_listing_status <> 'active' THEN
      RETURN jsonb_build_object('status','unavailable');
    END IF;
  ELSIF v_listing IS NOT NULL THEN
    RETURN jsonb_build_object('status','invalid');
  END IF;

  -- Lock both canonical contact keys, always email before phone. Locking only
  -- coalesce(email, phone) let concurrent submissions that shared a phone but
  -- used different emails both pass the per-contact count check. Canonicalizing
  -- the stored side too keeps older formatting variants inside the same limit.
  IF v_email IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('mitasafi:home-journey:lead'),
      hashtext('email:' || v_email));
  END IF;
  IF v_phone IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('mitasafi:home-journey:lead'),
      hashtext('phone:' || v_phone));
  END IF;
  IF (SELECT count(*) FROM public.home_journey_leads lead
      WHERE lead.created_at > v_now - interval '24 hours'
        AND ((v_email IS NOT NULL AND lead.email = v_email)
          OR (v_phone IS NOT NULL
            AND public.home_journey_canonical_phone(lead.phone) = v_phone))) >= 10 THEN
    RETURN jsonb_build_object('status','rate_limited');
  END IF;

  INSERT INTO public.home_journey_leads
    (lead_type,intent,listing_id,name,email,phone,criteria,message,created_at,updated_at)
  VALUES
    (v_type,v_intent,v_listing,v_name,v_email,v_phone,v_criteria,v_message,v_now,v_now)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('status','created','id',v_id);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR foreign_key_violation THEN
  RETURN jsonb_build_object('status','invalid');
END;
$$;

CREATE OR REPLACE FUNCTION public.list_home_journey_leads(
  p_admin_id uuid, p_status text, p_limit integer DEFAULT 21,
  p_after_at timestamptz DEFAULT NULL, p_after_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid, lead_type text, intent text, listing_id uuid, name text,
  status text, created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles role
    WHERE role.user_id=p_admin_id AND role.role='admin' AND role.is_active IS TRUE
  ) THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE='42501'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('new','in_progress','closed','all')
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 21
    OR (p_after_at IS NULL) <> (p_after_id IS NULL)
    OR (p_after_at IS NOT NULL AND NOT isfinite(p_after_at))
  THEN RAISE EXCEPTION 'Invalid lead queue filters.' USING ERRCODE='22023'; END IF;
  RETURN QUERY
  SELECT lead.id,lead.lead_type,lead.intent,lead.listing_id,lead.name,
    lead.status,lead.created_at,lead.updated_at
  FROM public.home_journey_leads lead
  WHERE (p_status='all' OR lead.status=p_status)
    AND (p_after_at IS NULL OR (lead.created_at,lead.id) < (p_after_at,p_after_id))
  ORDER BY lead.created_at DESC,lead.id DESC
  LIMIT p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_home_journey_lead(p_admin_id uuid, p_lead_id uuid)
RETURNS TABLE (
  id uuid, lead_type text, intent text, listing_id uuid, name text,
  email text, phone text, criteria jsonb, message text, status text,
  admin_notes text, created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles role
    WHERE role.user_id=p_admin_id AND role.role='admin' AND role.is_active IS TRUE
  ) THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE='42501'; END IF;
  RETURN QUERY
  SELECT lead.id,lead.lead_type,lead.intent,lead.listing_id,lead.name,
    lead.email,lead.phone,lead.criteria,lead.message,lead.status,
    lead.admin_notes,lead.created_at,lead.updated_at
  FROM public.home_journey_leads lead WHERE lead.id=p_lead_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_home_journey_lead(
  p_admin_id uuid, p_lead_id uuid, p_expected_status text,
  p_status text, p_admin_notes text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_lead public.home_journey_leads%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  PERFORM 1 FROM public.user_roles role
  WHERE role.user_id=p_admin_id AND role.role='admin' AND role.is_active IS TRUE
  FOR SHARE;
  IF NOT FOUND OR NOT public.admin_audit_live_profile(p_admin_id) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE='42501';
  END IF;
  IF p_expected_status IS NULL OR p_expected_status NOT IN ('new','in_progress','closed')
    OR p_status IS NULL OR p_status NOT IN ('new','in_progress','closed')
    OR char_length(p_admin_notes) > 4000
  THEN RETURN jsonb_build_object('status','invalid'); END IF;
  SELECT lead.* INTO v_lead FROM public.home_journey_leads lead
    WHERE lead.id=p_lead_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','unavailable'); END IF;
  IF v_lead.status=p_status AND v_lead.admin_notes IS NOT DISTINCT FROM p_admin_notes THEN
    RETURN jsonb_build_object('status','unchanged');
  END IF;
  IF v_lead.status <> p_expected_status THEN
    RETURN jsonb_build_object('status','changed');
  END IF;
  UPDATE public.home_journey_leads lead
    SET status=p_status,admin_notes=p_admin_notes,updated_at=v_now
    WHERE lead.id=p_lead_id;
  INSERT INTO public.audit_log
    (user_id,user_role,action,entity_type,entity_id,details,created_at)
  VALUES
    (p_admin_id,'admin','home_journey_lead_updated','home_journey_lead',p_lead_id,
      jsonb_build_object('previous_status',v_lead.status,'status',p_status),v_now);
  RETURN jsonb_build_object('status','saved');
END;
$$;

REVOKE ALL ON FUNCTION public.submit_home_journey_lead(jsonb),
  public.list_home_journey_leads(uuid,text,integer,timestamptz,uuid),
  public.get_home_journey_lead(uuid,uuid),
  public.update_home_journey_lead(uuid,uuid,text,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_home_journey_lead(jsonb),
  public.list_home_journey_leads(uuid,text,integer,timestamptz,uuid),
  public.get_home_journey_lead(uuid,uuid),
  public.update_home_journey_lead(uuid,uuid,text,text,text)
  TO service_role;

-- Legacy helper retained for compatibility. The scheduled digest route is the
-- delivery path and applies the full Browse location projection in TypeScript.
CREATE OR REPLACE FUNCTION public.match_listing_to_alerts(p_listing_id uuid)
RETURNS TABLE (alert_id uuid, email text, phone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT alert.id AS alert_id,alert.email AS email,alert.phone AS phone
  FROM public.search_alerts alert
  JOIN public.listings listing ON listing.id=p_listing_id
  WHERE alert.is_active IS TRUE AND listing.status='active'
    AND alert.intent=listing.intent
    AND (alert.verified_at IS NOT NULL OR alert.user_id IS NOT NULL)
    AND (alert.areas IS NULL OR cardinality(alert.areas)=0 OR listing.area=ANY(alert.areas))
    AND (alert.property_types IS NULL OR cardinality(alert.property_types)=0
      OR listing.property_type=ANY(alert.property_types))
    AND (alert.bedrooms_min IS NULL OR listing.bedrooms>=alert.bedrooms_min)
    AND (alert.bedrooms_max IS NULL OR listing.bedrooms<=alert.bedrooms_max)
    AND (alert.price_min IS NULL OR
      (CASE WHEN alert.intent='sale' THEN listing.sale_price ELSE listing.rent_amount END)>=alert.price_min)
    AND (alert.price_max IS NULL OR
      (CASE WHEN alert.intent='sale' THEN listing.sale_price ELSE listing.rent_amount END)<=alert.price_max)
    AND (NOT alert.verified_only OR listing.is_verified IS TRUE)
    AND (NOT alert.available_now OR listing.available_now IS TRUE)
    AND (NOT alert.has_tour OR listing.has_tour IS TRUE)
    AND (alert.search_query IS NULL OR position(lower(alert.search_query) IN
      lower(concat_ws(' ',listing.title,listing.description,listing.area)))>0)
    AND (alert.browse_filters IS NULL OR alert.browse_filters->>'location' IS NULL)
    AND (alert.browse_filters IS NULL OR alert.browse_filters->>'area' IS NULL
      OR listing.area=alert.browse_filters->>'area')
    AND (alert.browse_filters IS NULL OR alert.browse_filters->>'currency' IS NULL
      OR listing.currency=alert.browse_filters->>'currency')
    AND (alert.browse_filters IS NULL OR alert.browse_filters->>'residential' IS NULL
      OR (alert.browse_filters->>'residential')::boolean=(
        coalesce(listing.listing_category,'residential')='residential'));
$$;
REVOKE ALL ON FUNCTION public.match_listing_to_alerts(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_search_alert(p_alert jsonb, p_actor_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_email text := nullif(lower(btrim(p_alert->>'email') COLLATE "C"), '');
  v_phone text := nullif(btrim(p_alert->>'phone'), '');
  v_email_on boolean := coalesce(p_alert->>'notify_email' = 'true', false);
  v_sms_on boolean := coalesce(p_alert->>'notify_sms' = 'true', false);
  v_frequency text := coalesce(p_alert->>'frequency', 'instant');
  v_source text := coalesce(p_alert->>'source', 'manual');
  v_intent text := coalesce(p_alert->>'intent', 'rent');
  v_name text := nullif(btrim(p_alert->>'name'), '');
  v_areas text[];
  v_types text[];
  v_beds_min integer := (p_alert->>'bedrooms_min')::integer;
  v_beds_max integer := (p_alert->>'bedrooms_max')::integer;
  v_price_min numeric(14,2) := (p_alert->>'price_min')::numeric;
  v_price_max numeric(14,2) := (p_alert->>'price_max')::numeric;
  v_verified boolean := coalesce(p_alert->>'verified_only' = 'true', false);
  v_available boolean := coalesce(p_alert->>'available_now' = 'true', false);
  v_search_query text := nullif(btrim(p_alert->>'search_query'), '');
  v_has_tour boolean := coalesce(p_alert->>'has_tour' = 'true', false);
  v_browse_filters jsonb := nullif(p_alert->'browse_filters', 'null'::jsonb);
  v_browse_area text := nullif(btrim(v_browse_filters->>'area'), '');
  v_browse_location text := nullif(lower(btrim(v_browse_filters->>'location') COLLATE "C"), '');
  v_browse_currency text := v_browse_filters->>'currency';
  v_browse_residential jsonb := v_browse_filters->'residential';
  v_source_listing uuid := (p_alert->>'source_listing_id')::uuid;
  v_digest bytea;
  v_legacy_digest bytea;
  v_legacy_compatible boolean := false;
  v_legacy_price_min integer;
  v_legacy_price_max integer;
  v_now timestamptz;
  v_email_proved boolean := false;
  v_request_confirmation boolean := false;
  v_existing public.search_alerts%ROWTYPE;
  v_id uuid;
BEGIN
  IF coalesce(jsonb_typeof(p_alert), '') <> 'object' OR octet_length(p_alert::text) > 16384
    OR v_frequency NOT IN ('instant', 'daily', 'weekly')
    OR v_source NOT IN ('manual', 'no_results', 'unavailable_listing', 'similar_search', 'find_my_home')
    OR v_intent NOT IN ('rent', 'sale')
    OR char_length(v_name) > 120 OR v_name ~ '[[:cntrl:]]'
    OR char_length(v_search_query) > 160 OR v_search_query ~ '[[:cntrl:]]'
    OR coalesce(jsonb_typeof(p_alert->'search_query') NOT IN ('string', 'null'), false)
    OR coalesce(jsonb_typeof(p_alert->'has_tour') NOT IN ('boolean', 'null'), false)
    OR v_beds_min < 0 OR v_beds_max < 0 OR v_beds_min > v_beds_max
    OR v_price_min < 0 OR v_price_max < 0 OR v_price_min > v_price_max
    OR v_price_min > 999999999999.99 OR v_price_max > 999999999999.99
    OR NOT (v_email_on OR v_sms_on)
    OR (v_email_on AND (v_email IS NULL OR char_length(v_email) > 254
      OR v_email COLLATE "C" !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR v_email ~ '[[:cntrl:]]'))
    OR (v_sms_on AND (p_actor_id IS NULL OR v_phone IS NULL OR v_phone !~ '^\+254[17][0-9]{8}$'))
    OR (p_actor_id IS NOT NULL AND NOT public.rent_notice_actor_active(p_actor_id))
  THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  IF v_browse_filters IS NOT NULL THEN
    IF jsonb_typeof(v_browse_filters) <> 'object' THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
    IF v_browse_filters - ARRAY['area', 'location', 'currency', 'residential'] <> '{}'::jsonb
      OR jsonb_typeof(v_browse_filters->'area') NOT IN ('string', 'null')
      OR jsonb_typeof(v_browse_filters->'location') NOT IN ('string', 'null')
      OR v_browse_currency <> 'KES'
      OR jsonb_typeof(v_browse_residential) NOT IN ('boolean', 'null')
      OR char_length(v_browse_area) > 100 OR v_browse_area ~ '[[:cntrl:]]'
      OR char_length(v_browse_location) > 80 OR v_browse_location COLLATE "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
    -- An empty object still selects current Browse semantics. NULL belongs to
    -- older area lists, which used a different currency/area predicate.
    v_browse_filters := jsonb_strip_nulls(jsonb_build_object('area', v_browse_area,
      'location', v_browse_location, 'currency', v_browse_currency, 'residential', v_browse_residential));
  END IF;

  IF jsonb_typeof(p_alert->'areas') = 'array' THEN
    SELECT array_agg(DISTINCT btrim(value) ORDER BY btrim(value)) INTO v_areas
    FROM jsonb_array_elements_text(p_alert->'areas') AS items(value) WHERE nullif(btrim(value), '') IS NOT NULL;
  END IF;
  IF jsonb_typeof(p_alert->'property_types') = 'array' THEN
    SELECT array_agg(DISTINCT btrim(value) ORDER BY btrim(value)) INTO v_types
    FROM jsonb_array_elements_text(p_alert->'property_types') AS items(value) WHERE nullif(btrim(value), '') IS NOT NULL;
  END IF;
  IF cardinality(v_areas) > 30 OR cardinality(v_types) > 30
    OR EXISTS (SELECT 1 FROM unnest(v_areas || v_types) AS item WHERE char_length(item) > 100 OR item ~ '[[:cntrl:]]')
  THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  IF v_sms_on AND NOT EXISTS (
    SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'sms') AS contact WHERE contact.address = v_phone
  ) THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF NOT v_email_on THEN v_email := NULL; END IF;
  IF NOT v_sms_on THEN v_phone := NULL; END IF;
  IF p_actor_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('mitasafi:search-alert:owner'), hashtext(p_actor_id::text));
    -- Recheck after taking the owner lock to avoid stale verification results.
    IF NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  END IF;
  IF v_email_on THEN
    PERFORM pg_advisory_xact_lock(hashtext('mitasafi:search-alert:recipient'), hashtext(v_email));
    v_email_proved := EXISTS (
      SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'email') AS contact
      WHERE lower(contact.address COLLATE "C") = v_email);
  END IF;
  v_now := clock_timestamp();
  -- The original digest used integer prices. Keep that exact JSON shape for
  -- backward-compatible rental deduplication; numeric(14,2) would render 12000
  -- as 12000.00 and silently orphan every existing saved search.
  IF v_intent = 'rent'
    AND (v_price_min IS NULL OR (v_price_min = trunc(v_price_min) AND v_price_min <= 2147483647))
    AND (v_price_max IS NULL OR (v_price_max = trunc(v_price_max) AND v_price_max <= 2147483647))
  THEN
    v_legacy_compatible := true;
    v_legacy_price_min := v_price_min::integer;
    v_legacy_price_max := v_price_max::integer;
  END IF;
  v_legacy_digest := sha256(convert_to(jsonb_build_array(p_actor_id, v_email, v_phone, v_email_on, v_sms_on, v_frequency,
    v_name, v_areas, v_types, v_beds_min, v_beds_max, v_legacy_price_min, v_legacy_price_max, v_verified, v_available,
    v_source, v_source_listing, v_search_query, v_has_tour, v_browse_filters)::text, 'UTF8'));
  v_digest := sha256(convert_to(jsonb_build_array(p_actor_id, v_email, v_phone, v_email_on, v_sms_on, v_frequency,
    v_name, v_areas, v_types, v_beds_min, v_beds_max, v_price_min, v_price_max, v_verified, v_available,
    v_source, v_source_listing, v_search_query, v_has_tour, v_browse_filters, v_intent)::text, 'UTF8'));

  SELECT * INTO v_existing FROM public.search_alerts AS alert
  WHERE (alert.enrollment_digest = v_digest OR (v_legacy_compatible AND alert.enrollment_digest = v_legacy_digest))
    AND alert.is_active IS TRUE
    AND alert.user_id IS NOT DISTINCT FROM p_actor_id AND alert.email IS NOT DISTINCT FROM v_email
    AND alert.phone IS NOT DISTINCT FROM v_phone AND alert.notify_email = v_email_on AND alert.notify_sms = v_sms_on
  ORDER BY alert.created_at, alert.id LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    UPDATE public.search_alerts SET enrollment_digest = v_digest
    WHERE id = v_existing.id AND enrollment_digest IS DISTINCT FROM v_digest;
    v_existing.enrollment_digest := v_digest;
    IF v_email_proved AND v_existing.email_confirmed_at IS NULL THEN
      UPDATE public.search_alerts SET email_confirmed_at = v_now, verified_at = v_now WHERE id = v_existing.id;
      v_existing.email_confirmed_at := v_now;
    ELSIF v_email_on AND v_existing.email_confirmed_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM public.search_alerts AS alert WHERE alert.email = v_email
        AND alert.email_confirmation_requested_at > v_now - interval '15 minutes'
    ) THEN
      UPDATE public.search_alerts SET email_confirmation_requested_at = v_now WHERE id = v_existing.id;
      v_request_confirmation := true;
    END IF;
    RETURN jsonb_build_object('status', 'duplicate', 'id', v_existing.id,
      'email_confirmed', v_existing.email_confirmed_at IS NOT NULL, 'confirmation_requested', v_request_confirmation);
  END IF;

  IF (p_actor_id IS NOT NULL AND (SELECT count(*) FROM public.search_alerts AS alert WHERE alert.user_id = p_actor_id) >= 20)
    OR (p_actor_id IS NULL AND (SELECT count(*) FROM public.search_alerts AS alert WHERE alert.user_id IS NULL
          AND alert.email = v_email AND alert.is_active IS TRUE
          AND (alert.email_confirmed_at IS NOT NULL OR alert.created_at > v_now - interval '24 hours')) >= 5)
    OR (v_email_on AND NOT v_email_proved AND EXISTS (
      SELECT 1 FROM public.search_alerts AS alert WHERE alert.email = v_email
        AND alert.email_confirmation_requested_at > v_now - interval '15 minutes'))
  THEN RETURN jsonb_build_object('status', 'rate_limited'); END IF;

  v_request_confirmation := v_email_on AND NOT v_email_proved;
  INSERT INTO public.search_alerts (user_id, intent, email, phone, name, property_types, bedrooms_min, bedrooms_max,
    price_min, price_max, areas, verified_only, available_now, search_query, has_tour, browse_filters,
    notify_email, notify_sms, frequency, is_active,
    created_at, source, source_listing_id, enrollment_digest, email_confirmed_at, sms_confirmed_at,
    verified_at, email_confirmation_requested_at)
  VALUES (p_actor_id, v_intent, v_email, v_phone, v_name, v_types, v_beds_min, v_beds_max, v_price_min, v_price_max,
    v_areas, v_verified, v_available, v_search_query, v_has_tour, v_browse_filters,
    v_email_on, v_sms_on, v_frequency, true, v_now, v_source,
    v_source_listing, v_digest, CASE WHEN v_email_proved THEN v_now END, CASE WHEN v_sms_on THEN v_now END,
    CASE WHEN v_email_proved THEN v_now END, CASE WHEN v_request_confirmation THEN v_now END)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('status', 'created', 'id', v_id, 'email_confirmed', v_email_proved,
    'confirmation_requested', v_request_confirmation);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR foreign_key_violation THEN
  RETURN jsonb_build_object('status', 'unavailable');
END;
$$;

REVOKE ALL ON FUNCTION public.create_search_alert(jsonb, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_search_alert(jsonb, uuid)
  TO service_role;

-- Keep the legacy export key for compatibility; intent identifies sale alerts.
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
        SELECT id, created_at, intent, bedrooms_min, bedrooms_max, price_min, price_max,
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

CREATE OR REPLACE VIEW public.listings_public AS
 WITH v AS (
         SELECT l.id,
            l.landlord_id,
            l.building_id,
            l.unit_id,
            l.title,
            l.description,
            l.property_type,
            l.building_name,
            l.address,
            l.area,
            l.city,
            l.landmarks,
            l.latitude,
            l.longitude,
            l.hide_exact_address,
            l.bedrooms,
            l.bathrooms,
            l.size_sqft,
            l.size_unit,
            l.floor_level,
            l.total_floors,
            l.year_built,
            l.condition,
            l.furnishing,
            l.amenities,
            l.parking,
            l.parking_spaces,
            l.pet_policy,
            l.smoking_policy,
            l.security_features,
            l.utilities,
            l.photos,
            l.cover_photo,
            l.video_url,
            l.rent_amount,
            l.currency,
            l.rent_negotiable,
            l.deposit_months,
            l.deposit_amount,
            l.service_charge,
            l.lease_term,
            l.min_lease_months,
            l.available_from,
            l.available_now,
            l.payment_methods,
            l.rent_includes,
            l.status,
            l.views_count,
            l.inquiries_count,
            l.applications_count,
            l.featured_until,
            l.is_verified,
            l.verified_at,
            l.verified_by,
            l.published_at,
            l.expires_at,
            l.created_at,
            l.updated_at,
            l.listing_category,
            l.commercial_type,
            l.commercial_subtype,
            l.size_sqm,
            l.building_grade,
            l.ceiling_height_m,
            l.fitout_level,
            l.workstation_capacity,
            l.meeting_rooms,
            l.private_offices,
            l.has_reception,
            l.has_server_room,
            l.frontage_width_m,
            l.has_display_windows,
            l.seating_capacity,
            l.kitchen_area_sqm,
            l.has_grease_trap,
            l.has_exhaust_system,
            l.clear_height_m,
            l.loading_docks,
            l.drive_in_doors,
            l.floor_load_capacity,
            l.has_dock_levelers,
            l.vehicle_access,
            l.parking_spaces_count,
            l.ev_charging_stations,
            l.work_bays,
            l.plot_size_sqm,
            l.plot_size_acres,
            l.zoning_type,
            l.permitted_uses,
            l.room_count,
            l.star_rating,
            l.event_capacity_seated,
            l.event_capacity_standing,
            l.consultation_rooms,
            l.treatment_rooms,
            l.has_pharmacy_license,
            l.classroom_count,
            l.total_student_capacity,
            l.ministry_approved,
            l.commercial_attributes,
            l.tour_path,
            l.tour_duration_seconds,
            l.tour_size_bytes,
            l.tour_uploaded_at,
            l.has_tour,
            l.intent,
            l.sale_price,
            l.landlord_id = auth.uid() OR NOT COALESCE(l.hide_exact_address, false) AS reveal
           FROM public.listings l
          WHERE l.landlord_id = auth.uid() OR (l.status = ANY (ARRAY['active'::text, 'paused'::text, 'rented'::text]))
        )
 SELECT id,
    landlord_id,
    building_id,
    unit_id,
    title,
    description,
    property_type,
        CASE
            WHEN reveal THEN building_name
            ELSE NULL::text
        END AS building_name,
        CASE
            WHEN reveal THEN address
            ELSE NULL::text
        END AS address,
    area,
    city,
    landmarks,
        CASE
            WHEN reveal THEN latitude
            ELSE round(latitude / 0.005) * 0.005
        END AS latitude,
        CASE
            WHEN reveal THEN longitude
            ELSE round(longitude / 0.005) * 0.005
        END AS longitude,
    hide_exact_address,
    bedrooms,
    bathrooms,
    size_sqft,
    size_unit,
    floor_level,
    total_floors,
    year_built,
    condition,
    furnishing,
    amenities,
    parking,
    parking_spaces,
    pet_policy,
    smoking_policy,
    security_features,
    utilities,
    photos,
    cover_photo,
    video_url,
    rent_amount,
    currency,
    rent_negotiable,
    deposit_months,
    deposit_amount,
    service_charge,
    lease_term,
    min_lease_months,
    available_from,
    available_now,
    payment_methods,
    rent_includes,
    status,
    views_count,
    inquiries_count,
    applications_count,
    featured_until,
    is_verified,
    verified_at,
    verified_by,
    published_at,
    expires_at,
    created_at,
    updated_at,
    listing_category,
    commercial_type,
    commercial_subtype,
    size_sqm,
    building_grade,
    ceiling_height_m,
    fitout_level,
    workstation_capacity,
    meeting_rooms,
    private_offices,
    has_reception,
    has_server_room,
    frontage_width_m,
    has_display_windows,
    seating_capacity,
    kitchen_area_sqm,
    has_grease_trap,
    has_exhaust_system,
    clear_height_m,
    loading_docks,
    drive_in_doors,
    floor_load_capacity,
    has_dock_levelers,
    vehicle_access,
    parking_spaces_count,
    ev_charging_stations,
    work_bays,
    plot_size_sqm,
    plot_size_acres,
    zoning_type,
    permitted_uses,
    room_count,
    star_rating,
    event_capacity_seated,
    event_capacity_standing,
    consultation_rooms,
    treatment_rooms,
    has_pharmacy_license,
    classroom_count,
    total_student_capacity,
    ministry_approved,
    commercial_attributes,
    tour_path,
    tour_duration_seconds,
    tour_size_bytes,
    tour_uploaded_at,
    has_tour,
    intent,
    sale_price
   FROM v;

COMMENT ON COLUMN public.listings.intent IS
  'rent keeps legacy rental behavior; sale uses sale_price and MitaSafi team inquiries.';
COMMENT ON COLUMN public.listings.sale_price IS
  'Positive asking price for published sale rows; nullable only while unavailable/draft.';
COMMENT ON COLUMN public.search_alerts.intent IS
  'Separates rental and sale saved searches and selects the matching price column.';
NOTIFY pgrst, 'reload schema';
