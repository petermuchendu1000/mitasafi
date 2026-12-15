-- =============================================================================
-- Behavioural proof for 20261215000000_inquiry_attribution_integrity.sql
-- =============================================================================
-- The catalogue can show that the grant is narrow and the trigger is attached.
-- It cannot show that a visitor with nothing but the public key is unable to
-- file a lead against a landlord who never advertised, or to sign somebody
-- else's name to it. Every case here goes through the table as a real role.
--
-- The first case is the one that matters most in the other direction: sending
-- an inquiry without an account is the product, not a loophole, and it has to
-- keep working.
--
-- Run:  psql "$DB" -f supabase/tests/inquiry_attribution_test.sql
-- =============================================================================
DO $IQ$
DECLARE
  pass int := 0;
  fail int := 0;
  rep  text := E'\n';
  v_owner   uuid := gen_random_uuid();   -- advertised the flat
  v_other   uuid := gen_random_uuid();   -- advertised nothing
  v_victim  uuid := gen_random_uuid();   -- sent nothing
  v_guest   uuid := gen_random_uuid();   -- a signed-in visitor
  v_live    uuid := gen_random_uuid();
  v_paused  uuid := gen_random_uuid();
  v_row     uuid;
  v_n       int;
  v_txt     text;
BEGIN
  INSERT INTO auth.users (id,email) VALUES
    (v_owner,'iq-owner@test.invalid'), (v_other,'iq-other@test.invalid'),
    (v_victim,'iq-victim@test.invalid'), (v_guest,'iq-guest@test.invalid');
  INSERT INTO public.profiles (id,email) VALUES
    (v_owner,'iq-owner@test.invalid'), (v_other,'iq-other@test.invalid'),
    (v_victim,'iq-victim@test.invalid'), (v_guest,'iq-guest@test.invalid');
  INSERT INTO public.listings
    (id,landlord_id,title,description,property_type,address,area,rent_amount,status)
  VALUES
    (v_live,  v_owner,'A flat','d','apartment','1 Rd','Kilimani',50000,'active'),
    (v_paused,v_owner,'B flat','d','apartment','2 Rd','Karen',   60000,'paused');

  -- ===== Q1: an anonymous visitor can still send a lead ====================
  PERFORM set_config('request.jwt.claim.sub','',true);
  SET LOCAL ROLE anon;
  INSERT INTO public.inquiries (listing_id,name,phone,message)
  VALUES (v_live,'A Visitor','+254700000001','Is it still available?');
  RESET ROLE;
  SELECT id INTO v_row FROM public.inquiries WHERE listing_id = v_live;
  IF v_row IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.inquiries
     WHERE id = v_row AND landlord_id = v_owner AND user_id IS NULL
       AND status = 'new' AND landlord_notes IS NULL) THEN
    pass:=pass+1; rep:=rep||'PASS Q1  an anonymous lead is accepted and attributed to the advertiser'||E'\n';
  ELSE
    fail:=fail+1; rep:=rep||'FAIL Q1  the anonymous contact path is broken'||E'\n';
  END IF;

  -- ===== Q2..Q5: the attribution columns are not the visitor's to write ====
  v_n := 0;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub','',true);
    SET LOCAL ROLE anon;
    INSERT INTO public.inquiries (listing_id,landlord_id,name,phone)
    VALUES (v_live,v_other,'N','+254700000002');
    RESET ROLE;
  EXCEPTION WHEN insufficient_privilege THEN RESET ROLE; v_n := v_n + 1; END;
  IF v_n = 1 THEN
    pass:=pass+1; rep:=rep||'PASS Q2  a visitor cannot name the landlord'||E'\n';
  ELSE fail:=fail+1; rep:=rep||'FAIL Q2  a visitor named the landlord'||E'\n'; END IF;

  v_n := 0;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub','',true);
    SET LOCAL ROLE anon;
    INSERT INTO public.inquiries (listing_id,user_id,name,phone)
    VALUES (v_live,v_victim,'N','+254700000003');
    RESET ROLE;
  EXCEPTION WHEN insufficient_privilege THEN RESET ROLE; v_n := v_n + 1; END;
  IF v_n = 1 THEN
    pass:=pass+1; rep:=rep||'PASS Q3  a visitor cannot sign somebody else''s name to a lead'||E'\n';
  ELSE fail:=fail+1; rep:=rep||'FAIL Q3  a lead was attributed to a user who sent nothing'||E'\n'; END IF;

  v_n := 0;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub','',true);
    SET LOCAL ROLE anon;
    INSERT INTO public.inquiries (listing_id,name,phone,landlord_notes)
    VALUES (v_live,'N','+254700000004','a note the landlord never wrote');
    RESET ROLE;
  EXCEPTION WHEN insufficient_privilege THEN RESET ROLE; v_n := v_n + 1; END;
  IF v_n = 1 THEN
    pass:=pass+1; rep:=rep||'PASS Q4  a visitor cannot write the landlord''s private note'||E'\n';
  ELSE fail:=fail+1; rep:=rep||'FAIL Q4  a visitor wrote the landlord''s private note'||E'\n'; END IF;

  v_n := 0;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub','',true);
    SET LOCAL ROLE anon;
    INSERT INTO public.inquiries (listing_id,name,phone,status)
    VALUES (v_live,'N','+254700000005','contacted');
    RESET ROLE;
  EXCEPTION WHEN insufficient_privilege THEN RESET ROLE; v_n := v_n + 1; END;
  IF v_n = 1 THEN
    pass:=pass+1; rep:=rep||'PASS Q5  a visitor cannot decide where the lead sits in the queue'||E'\n';
  ELSE fail:=fail+1; rep:=rep||'FAIL Q5  a visitor set the lead status'||E'\n'; END IF;

  -- ===== Q6: a signed-in visitor is recorded as themselves =================
  PERFORM set_config('request.jwt.claim.sub', v_guest::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.inquiries (listing_id,name,phone)
  VALUES (v_live,'Guest','+254700000006');
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.inquiries
    WHERE listing_id = v_live AND phone = '+254700000006'
      AND user_id = v_guest AND landlord_id = v_owner) THEN
    pass:=pass+1; rep:=rep||'PASS Q6  a signed-in lead is recorded as the account that sent it'||E'\n';
  ELSE fail:=fail+1; rep:=rep||'FAIL Q6  the signed-in sender was not recorded'||E'\n'; END IF;

  -- ===== Q7: a listing that is not advertising takes no leads =============
  BEGIN
    PERFORM set_config('request.jwt.claim.sub','',true);
    SET LOCAL ROLE anon;
    INSERT INTO public.inquiries (listing_id,name,phone)
    VALUES (v_paused,'N','+254700000007');
    RESET ROLE;
    fail:=fail+1; rep:=rep||'FAIL Q7  a paused listing accepted a lead'||E'\n';
  EXCEPTION WHEN raise_exception THEN
    RESET ROLE;
    pass:=pass+1; rep:=rep||'PASS Q7  a paused listing takes no leads'||E'\n';
  END;

  -- ===== Q8: a listing that does not exist takes no leads =================
  BEGIN
    PERFORM set_config('request.jwt.claim.sub','',true);
    SET LOCAL ROLE anon;
    INSERT INTO public.inquiries (listing_id,name,phone)
    VALUES (gen_random_uuid(),'N','+254700000008');
    RESET ROLE;
    fail:=fail+1; rep:=rep||'FAIL Q8  a lead was filed against no listing'||E'\n';
  EXCEPTION WHEN no_data_found OR foreign_key_violation THEN
    RESET ROLE;
    pass:=pass+1; rep:=rep||'PASS Q8  a lead against a missing listing is refused'||E'\n';
  END;

  -- ===== Q9: an owner does not inquire on their own listing ===============
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO public.inquiries (listing_id,name,phone)
    VALUES (v_live,'Me','+254700000009');
    RESET ROLE;
    fail:=fail+1; rep:=rep||'FAIL Q9  an owner inquired on their own listing'||E'\n';
  EXCEPTION WHEN raise_exception THEN
    RESET ROLE;
    pass:=pass+1; rep:=rep||'PASS Q9  an owner cannot inquire on their own listing'||E'\n';
  END;

  -- ===== Q10: the server still writes a sender, and is still corrected ====
  -- The route holds no JWT, so it keeps the user_id it supplies. It does not
  -- get to keep a landlord_id of its own choosing.
  PERFORM set_config('request.jwt.claim.sub','',true);
  SET LOCAL ROLE service_role;
  INSERT INTO public.inquiries (listing_id,landlord_id,user_id,name,phone,status,landlord_notes)
  VALUES (v_live,v_other,v_victim,'Server','+254700000010','contacted','note');
  RESET ROLE;
  SELECT landlord_id::text || '/' || coalesce(user_id::text,'-') || '/' || status
         || '/' || coalesce(landlord_notes,'-')
    INTO v_txt FROM public.inquiries
   WHERE listing_id = v_live AND phone = '+254700000010';
  IF v_txt = v_owner::text || '/' || v_victim::text || '/new/-' THEN
    pass:=pass+1; rep:=rep||'PASS Q10 the server keeps its sender and loses its chosen landlord'||E'\n';
  ELSE
    fail:=fail+1; rep:=rep||'FAIL Q10 server insert came out as '||coalesce(v_txt,'NULL')||E'\n';
  END IF;

  -- ===== Q11: nobody holds a lead they never received or sent =============
  PERFORM set_config('request.jwt.claim.sub', v_other::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.inquiries;
  RESET ROLE;
  IF v_n = 0 THEN
    pass:=pass+1; rep:=rep||'PASS Q11 a landlord who advertised nothing holds no leads'||E'\n';
  ELSE
    fail:=fail+1; rep:=rep||'FAIL Q11 an unrelated landlord holds '||v_n||' lead(s)'||E'\n';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_victim::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.inquiries;
  RESET ROLE;
  -- Q10 is the server deliberately recording this account as the sender, which
  -- is the one path allowed to do so. Nothing a visitor did may show up here.
  IF v_n = 1 THEN
    pass:=pass+1; rep:=rep||'PASS Q12 the only lead in a sender''s name is the one the server put there'||E'\n';
  ELSE
    fail:=fail+1; rep:=rep||'FAIL Q12 a user who sent nothing holds '||v_n||' lead(s)'||E'\n';
  END IF;

  -- ===== Q13: the lead fields are writable, the attribution is not =======
  IF  has_column_privilege('anon','public.inquiries','listing_id','INSERT')
  AND has_column_privilege('anon','public.inquiries','name','INSERT')
  AND has_column_privilege('anon','public.inquiries','phone','INSERT')
  AND has_column_privilege('anon','public.inquiries','message','INSERT')
  AND has_column_privilege('anon','public.inquiries','source','INSERT')
  AND NOT has_column_privilege('anon','public.inquiries','landlord_id','INSERT')
  AND NOT has_column_privilege('anon','public.inquiries','user_id','INSERT')
  AND NOT has_column_privilege('anon','public.inquiries','status','INSERT')
  AND NOT has_column_privilege('anon','public.inquiries','landlord_notes','INSERT')
  AND NOT has_column_privilege('anon','public.inquiries','id','INSERT')
  AND NOT has_column_privilege('anon','public.inquiries','created_at','INSERT')
  AND NOT has_column_privilege('authenticated','public.inquiries','user_id','INSERT')
  AND NOT has_column_privilege('authenticated','public.inquiries','landlord_id','INSERT')
  AND has_table_privilege('service_role','public.inquiries','INSERT') THEN
    pass:=pass+1; rep:=rep||'PASS Q13 the visitor writes the lead and nothing else'||E'\n';
  ELSE
    fail:=fail+1; rep:=rep||'FAIL Q13 the insert privileges have drifted'||E'\n';
  END IF;

  -- ===== Q14: the second line is still there ==============================
  -- The trigger always makes a row satisfy this policy, so no behaviour above
  -- can tell a real predicate from WITH CHECK (true). It is here for the case
  -- where the trigger stops forcing these two and the columns are grantable
  -- again, which is the only combination that gets past everything else.
  SELECT coalesce(pg_get_expr(polwithcheck, polrelid),'-') INTO v_txt
    FROM pg_policy
   WHERE polrelid = 'public.inquiries'::regclass AND polcmd::text = 'a';
  IF v_txt LIKE '%status%' AND v_txt LIKE '%landlord_notes%'
     AND EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgrelid = 'public.inquiries'::regclass
                    AND tgname = 'inquiries_bi' AND NOT tgisinternal) THEN
    pass:=pass+1; rep:=rep||'PASS Q14 the insert policy still states something and the trigger is attached'||E'\n';
  ELSE
    fail:=fail+1; rep:=rep||'FAIL Q14 insert check is now: '||coalesce(v_txt,'NULL')||E'\n';
  END IF;

  RAISE EXCEPTION E'INQUIRY_ATTRIBUTION_RESULT pass=% fail=%\n%', pass, fail, rep;
END
$IQ$;
