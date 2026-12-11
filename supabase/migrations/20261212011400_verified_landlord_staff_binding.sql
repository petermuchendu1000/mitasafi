-- Keep the staff record separate from proof of the account that may use it.
CREATE SCHEMA IF NOT EXISTS staff_access_private;
REVOKE ALL ON SCHEMA staff_access_private FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION staff_access_private.phone_key(p_phone text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = ''
AS $$
  SELECT CASE WHEN btrim(p_phone) COLLATE "C" ~ '^\+?254[17][0-9]{8}$'
    THEN '+' || ltrim(btrim(p_phone), '+') END;
$$;

CREATE OR REPLACE FUNCTION staff_access_private.verified_account(p_phone text)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT min(account.id::text)::uuid
  FROM auth.users AS account
  CROSS JOIN LATERAL public.rent_notice_contact(account.id, 'sms') AS verified
  WHERE staff_access_private.phone_key(to_jsonb(account)->>'phone') = p_phone
    AND verified.address = p_phone
  HAVING count(*) = 1;
$$;

-- The policy uses this helper by OID. The private schema stays unavailable
-- to API roles, and the helper can check only the caller's own proof.
CREATE OR REPLACE FUNCTION staff_access_private.current_account_phone_matches(p_phone text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.rent_notice_contact((SELECT auth.uid()), 'sms') AS verified
    WHERE verified.address = staff_access_private.phone_key(p_phone)
  );
$$;

REVOKE ALL ON FUNCTION staff_access_private.phone_key(text),
  staff_access_private.verified_account(text),
  staff_access_private.current_account_phone_matches(text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION staff_access_private.current_account_phone_matches(text)
TO authenticated;

DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy
    WHERE polrelid = 'public.property_staff'::regclass
      AND polname = 'property_staff_verified_link'
  ) THEN
    CREATE POLICY property_staff_verified_link ON public.property_staff
      AS RESTRICTIVE FOR SELECT TO authenticated
      USING (
        landlord_id = (SELECT auth.uid())
        OR (
          user_id = (SELECT auth.uid())
          AND staff_access_private.current_account_phone_matches(phone)
        )
      );
  END IF;
END
$policy$;

CREATE OR REPLACE FUNCTION public.property_staff_before_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  bad_building uuid;
  phone_key text := staff_access_private.phone_key(NEW.phone);
  matched_account uuid;
BEGIN
  NEW.landlord_id := COALESCE(NEW.landlord_id, auth.uid());

  SELECT assigned.id INTO bad_building
  FROM unnest(NEW.building_ids) AS assigned(id)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.buildings AS building
    WHERE building.id = assigned.id AND building.landlord_id = NEW.landlord_id
  )
  LIMIT 1;
  IF bad_building IS NOT NULL THEN
    RAISE EXCEPTION 'Building is outside this landlord portfolio.' USING ERRCODE = '28000';
  END IF;

  IF NEW.first_name IS NOT NULL OR NEW.last_name IS NOT NULL THEN
    NEW.full_name := btrim(coalesce(NEW.first_name, '') || ' ' || coalesce(NEW.last_name, ''));
  END IF;
  IF NEW.all_properties THEN NEW.building_ids := '{}'; END IF;

  IF TG_OP = 'UPDATE' AND OLD.user_id IS NOT NULL THEN
    -- A changed phone or missing proof ends the existing link. A later save
    -- can establish a new link deliberately.
    IF NEW.user_id IS DISTINCT FROM OLD.user_id
      OR phone_key IS DISTINCT FROM staff_access_private.phone_key(OLD.phone)
      OR NOT EXISTS (
        SELECT 1 FROM public.rent_notice_contact(OLD.user_id, 'sms') AS verified
        WHERE verified.address = phone_key
      ) THEN
      NEW.user_id := NULL;
    END IF;
  ELSE
    NEW.user_id := NULL;
    NEW.accepted_at := NULL;
    IF NEW.status IS DISTINCT FROM 'suspended' THEN
      matched_account := staff_access_private.verified_account(phone_key);
      IF matched_account IS DISTINCT FROM NEW.landlord_id THEN
        NEW.user_id := matched_account;
      END IF;
    END IF;
  END IF;

  IF NEW.user_id IS NULL THEN
    NEW.accepted_at := NULL;
    IF NEW.status IS DISTINCT FROM 'suspended' THEN NEW.status := 'invited'; END IF;
  ELSIF NEW.status IS DISTINCT FROM 'suspended' THEN
    NEW.status := 'active';
    NEW.accepted_at := COALESCE(NEW.accepted_at, now());
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.property_staff_before_write()
FROM PUBLIC, anon, authenticated, service_role;

-- Keep validated historical links and existing suspensions. Remove only their
-- account binding when the verified match is missing, different or ambiguous.
WITH linked_phones AS (
  SELECT DISTINCT staff_access_private.phone_key(phone) AS address
  FROM public.property_staff
  WHERE user_id IS NOT NULL
), unique_matches AS (
  SELECT verified.address, min(account.id::text)::uuid AS user_id
  FROM auth.users AS account
  JOIN linked_phones AS target
    ON target.address = staff_access_private.phone_key(to_jsonb(account)->>'phone')
  CROSS JOIN LATERAL public.rent_notice_contact(account.id, 'sms') AS verified
  WHERE verified.address = target.address
  GROUP BY verified.address
  HAVING count(*) = 1
)
UPDATE public.property_staff AS member
SET user_id = NULL
WHERE member.user_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM unique_matches AS verified
    WHERE verified.address = staff_access_private.phone_key(member.phone)
      AND verified.user_id = member.user_id
  );
