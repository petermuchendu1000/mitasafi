DO $test$
<<fixture>>
DECLARE
  admin_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  stranger_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  occupant_id uuid;
  lease_id uuid;
  statement_id uuid;
  authorization_id uuid;
  transaction_id uuid;
  claim_id uuid;
  notice_id uuid;
  replacement_id uuid;
  proof_at timestamptz;
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date-5;
  event constant text := 'lease_refund_payment_returned';
  scenario text;
  result jsonb;
  expected_notices integer;
  affected integer;
  sections integer := 0;
BEGIN
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS role(name)
    WHERE has_function_privilege(role.name,'public.emit_lease_deposit_refund_return_notice(uuid)','EXECUTE')
      OR has_function_privilege(role.name,'public.notify_lease_deposit_refund_returned()','EXECUTE')
      OR has_function_privilege(role.name,'public.guard_lease_deposit_refund_return_notice()','EXECUTE')
      OR has_function_privilege(role.name,'public.remove_erased_lease_deposit_refund_return_notices()','EXECUTE')
      OR has_table_privilege(role.name,'public.lease_deposit_refund_return_notice_marks','SELECT,INSERT,UPDATE,DELETE')
  ) THEN RAISE EXCEPTION 'Refund return notification or mark has a client write surface'; END IF;
  sections := sections+1;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (admin_id,'return-notice-admin@test.invalid'),
    (owner_id,'return-notice-owner@test.invalid'),(renter_id,'return-notice-renter@test.invalid'),
    (stranger_id,'return-notice-stranger@test.invalid');
  UPDATE auth.users SET phone='254712044555',phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (admin_id,owner_id,renter_id,stranger_id);
  PERFORM public.grant_admin_role(admin_id,'Fixture for refund return notifications');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true);
  SET LOCAL ROLE service_role;
  PERFORM public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'NOTICE-PROOF-1');
  PERFORM public.set_my_rent_notice_channel(renter_id,'sms');
  RESET ROLE;

  FOREACH scenario IN ARRAY ARRAY['live','historical_due','historical_replaced','historical_multiple','historical_review',
    'historical_reassigned','historical_balance_changed','historical_inactive_owner'] LOOP
    occupant_id := gen_random_uuid();
    lease_id := gen_random_uuid();
    transaction_id := gen_random_uuid();
    INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
      VALUES (occupant_id,owner_id,renter_id,'Private fixture renter','+12025550165');
    INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
      VALUES (lease_id,owner_id,'Private fixture unit','1br',1000,'KES');
    INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,
      deposit_amount,deposit_status,deposit_refunded)
      VALUES (lease_id,lease_id,occupant_id,owner_id,ending-180,ending,1000,'expired',3250,'held',0);

    SET LOCAL ROLE service_role;
    result := public.publish_lease_move_out_settlement(owner_id,lease_id,3250,'[]',
      public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}');
    statement_id := (result->>'id')::uuid;
    PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
    PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
      public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
    result := public.authorize_lease_deposit_refund(owner_id,statement_id,
      public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
    IF result->>'outcome' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION '% authorization failed: %',scenario,result; END IF;
    authorization_id := (result->>'id')::uuid;
    SELECT (entry->>'claim_token')::uuid INTO STRICT claim_id
      FROM jsonb_array_elements(public.claim_lease_deposit_refund_checks(merchant_id)->'checks') AS checks(entry)
      WHERE entry->>'authorization_id'=authorization_id::text;
    proof_at := clock_timestamp();
    RESET ROLE;

    IF scenario='live' THEN
      SET LOCAL ROLE service_role;
      result := public.close_returned_lease_deposit_refund_attempt(merchant_id,authorization_id,gen_random_uuid(),
        transaction_id,'DF-'||authorization_id,3250,'KES','254712044555','debit-'||transaction_id,proof_at,
        'credit-'||transaction_id,proof_at,proof_at,proof_at);
      IF result->>'outcome' IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'Unproven return fixture did not stay stale'; END IF;
      RESET ROLE;
      IF EXISTS (SELECT 1 FROM public.notifications AS notice WHERE notice.entity_id=fixture.lease_id AND notice.metadata->>'event'=event)
        OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_return_notice_marks AS mark WHERE mark.authorization_id=fixture.authorization_id)
      THEN RAISE EXCEPTION 'An approved but unproven return notified the inbox'; END IF;

      -- A failed surrounding transaction must roll back the alert and its mark with the proof.
      BEGIN
        SET LOCAL ROLE service_role;
        result := public.close_returned_lease_deposit_refund_attempt(merchant_id,authorization_id,claim_id,
          transaction_id,'DF-'||authorization_id,3250,'KES','254712044555','debit-'||transaction_id,proof_at,
          'credit-'||transaction_id,proof_at,proof_at,proof_at);
        IF result->>'outcome' IS DISTINCT FROM 'closed' THEN RAISE EXCEPTION 'Return failed in transaction fixture: %',result; END IF;
        RESET ROLE;
        IF (SELECT count(*) FROM public.notifications AS notice
          WHERE notice.entity_id=fixture.lease_id AND notice.metadata->>'event'=event) <> 2
        THEN RAISE EXCEPTION 'The alerts were outside the proof transaction'; END IF;
        RAISE SQLSTATE 'P7101';
      EXCEPTION WHEN SQLSTATE 'P7101' THEN NULL;
      END;
      IF EXISTS (SELECT 1 FROM public.notifications AS notice WHERE notice.entity_id=fixture.lease_id AND notice.metadata->>'event'=event)
        OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_return_notice_marks AS mark WHERE mark.authorization_id=fixture.authorization_id)
      THEN RAISE EXCEPTION 'An aborted refund transaction left a notice or processed mark'; END IF;
      sections := sections+1;
    ELSE
      ALTER TABLE public.lease_deposit_refund_authorizations DISABLE TRIGGER notify_lease_deposit_refund_returned;
    END IF;

    SET LOCAL ROLE service_role;
    result := public.close_returned_lease_deposit_refund_attempt(merchant_id,authorization_id,claim_id,transaction_id,
      'DF-'||authorization_id,3250,'KES','254712044555','debit-'||transaction_id,proof_at,
      'credit-'||transaction_id,proof_at,proof_at,proof_at);
    IF result->>'outcome' IS DISTINCT FROM 'closed' THEN RAISE EXCEPTION '% proof failed: %',scenario,result; END IF;
    result := public.close_returned_lease_deposit_refund_attempt(merchant_id,authorization_id,claim_id,transaction_id,
      'DF-'||authorization_id,3250,'KES','254712044555','debit-'||transaction_id,proof_at,
      'credit-'||transaction_id,proof_at,proof_at,proof_at);
    IF result->>'outcome' IS DISTINCT FROM 'duplicate' THEN RAISE EXCEPTION '% proof replay failed: %',scenario,result; END IF;
    RESET ROLE;

    IF scenario <> 'live' THEN
      ALTER TABLE public.lease_deposit_refund_authorizations ENABLE TRIGGER notify_lease_deposit_refund_returned;
      IF EXISTS (SELECT 1 FROM public.notifications AS notice WHERE notice.entity_id=fixture.lease_id AND notice.metadata->>'event'=event)
      THEN RAISE EXCEPTION 'The historical proof fixture did not start without notices'; END IF;
    END IF;

    CASE scenario
      WHEN 'historical_replaced' THEN
        -- A newer authorization suppresses history even when the landlord later cancels it.
        SET LOCAL ROLE service_role;
        result := public.authorize_lease_deposit_refund(owner_id,statement_id,
          public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
        replacement_id := (result->>'id')::uuid;
        IF result->>'outcome' IS DISTINCT FROM 'authorized'
          OR public.cancel_lease_deposit_refund_authorization(owner_id,replacement_id)->>'outcome' IS DISTINCT FROM 'cancelled'
        THEN RAISE EXCEPTION 'Newer authorization fixture failed: %',result; END IF;
        RESET ROLE;
      WHEN 'historical_multiple' THEN
        -- Two closed legacy attempts can produce only the latest catch-up.
        replacement_id := authorization_id;
        ALTER TABLE public.lease_deposit_refund_authorizations DISABLE TRIGGER notify_lease_deposit_refund_returned;
        SET LOCAL ROLE service_role;
        result := public.authorize_lease_deposit_refund(owner_id,statement_id,
          public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
        IF result->>'outcome' IS DISTINCT FROM 'authorized'
        THEN RAISE EXCEPTION 'Second historical authorization fixture failed: %',result; END IF;
        authorization_id := (result->>'id')::uuid;
        transaction_id := gen_random_uuid();
        SELECT (entry->>'claim_token')::uuid INTO STRICT claim_id
          FROM jsonb_array_elements(public.claim_lease_deposit_refund_checks(merchant_id)->'checks') AS checks(entry)
          WHERE entry->>'authorization_id'=authorization_id::text;
        proof_at := clock_timestamp();
        result := public.close_returned_lease_deposit_refund_attempt(merchant_id,authorization_id,claim_id,transaction_id,
          'DF-'||authorization_id,3250,'KES','254712044555','debit-'||transaction_id,proof_at,
          'credit-'||transaction_id,proof_at,proof_at,proof_at);
        IF result->>'outcome' IS DISTINCT FROM 'closed'
        THEN RAISE EXCEPTION 'Second historical return fixture failed: %',result; END IF;
        RESET ROLE;
        ALTER TABLE public.lease_deposit_refund_authorizations ENABLE TRIGGER notify_lease_deposit_refund_returned;
        PERFORM public.emit_lease_deposit_refund_return_notice(replacement_id);
        IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_return_notice_marks AS mark WHERE mark.authorization_id=replacement_id)
        THEN RAISE EXCEPTION 'An older return was marked ahead of a newer proven return'; END IF;
      WHEN 'historical_review' THEN
        SET LOCAL ROLE service_role;
        result := public.apply_lease_deposit_refund_evidence(authorization_id,'late-'||transaction_id,merchant_id,
          transaction_id,'DF-'||authorization_id,3250,'KES','254712044555','SUCCESS','RNTNOTICE1',clock_timestamp(),
          'debit-'||transaction_id);
        IF result->>'outcome' IS DISTINCT FROM 'review' THEN RAISE EXCEPTION 'Contradictory evidence fixture failed: %',result; END IF;
        RESET ROLE;
      WHEN 'historical_reassigned' THEN
        UPDATE public.tenants SET user_id=stranger_id WHERE id=occupant_id;
      WHEN 'historical_balance_changed' THEN
        UPDATE public.leases AS lease SET deposit_amount=3200 WHERE lease.id=fixture.lease_id;
      WHEN 'historical_inactive_owner' THEN
        UPDATE public.user_roles SET is_active=false WHERE user_id=owner_id AND role='landlord';
      ELSE NULL;
    END CASE;

    -- The backfill acquires the same lease lock before rereading this helper's eligibility.
    PERFORM public.lock_lease_deposit_refund(statement_id);
    PERFORM public.emit_lease_deposit_refund_return_notice(authorization_id);
    PERFORM public.emit_lease_deposit_refund_return_notice(authorization_id);
    expected_notices := CASE WHEN scenario IN ('live','historical_due','historical_multiple') THEN 2
      WHEN scenario='historical_inactive_owner' THEN 1 ELSE 0 END;
    IF (SELECT count(*) FROM public.notifications AS notice
      WHERE notice.entity_id=fixture.lease_id AND notice.metadata->>'event'=event) <> expected_notices
      OR (SELECT count(*) FROM public.lease_deposit_refund_return_notice_marks AS mark
        WHERE mark.authorization_id=fixture.authorization_id) <> (CASE WHEN expected_notices > 0 THEN 1 ELSE 0 END)
    THEN RAISE EXCEPTION 'Return inbox eligibility or replay failed for %',scenario; END IF;

    IF EXISTS (
      SELECT 1 FROM public.notifications AS notice WHERE notice.entity_id=fixture.lease_id AND notice.metadata->>'event'=event
        AND (notice.title <> 'Refund transfer returned' OR notice.type <> 'system' OR notice.entity_type <> 'lease'
          OR notice.in_app IS DISTINCT FROM true OR notice.email IS DISTINCT FROM false OR notice.sms IS DISTINCT FROM false
          OR notice.metadata <> jsonb_build_object('event',event,'statement_id',fixture.statement_id)
          OR (notice.user_role,notice.user_id,notice.action_url) NOT IN (
            ('landlord',owner_id,'/dashboard/landlord/rent/deposits/refunds?statement='||fixture.statement_id),
            ('customer',renter_id,'/dashboard/rent/deposits/refunds?statement='||fixture.statement_id))
          OR (notice.user_role='landlord' AND notice.message<>'The transfer came back to your payout wallet. Open the refund to review another attempt.')
          OR (notice.user_role='customer' AND notice.message<>'The transfer came back before it reached you. Your refund is still due.')
          OR concat_ws(' ',notice.title,notice.message) ~ '(3250|254712044555|Private fixture)')
    ) OR EXISTS (SELECT 1 FROM public.payments AS payment WHERE payment.lease_id=fixture.lease_id)
      OR NOT EXISTS (SELECT 1 FROM public.leases AS lease WHERE lease.id=fixture.lease_id
        AND lease.deposit_status='held' AND lease.deposit_refunded=0)
    THEN RAISE EXCEPTION '% notice disclosed private proof or changed held funds',scenario; END IF;
    sections := sections+1;

    IF scenario='live' THEN
      SELECT notice.id INTO STRICT notice_id FROM public.notifications AS notice
      WHERE notice.entity_id=fixture.lease_id AND notice.user_id=fixture.renter_id AND notice.metadata->>'event'=event;

      PERFORM set_config('request.jwt.claim.sub',stranger_id::text,true);
      SET LOCAL ROLE authenticated;
      IF EXISTS (SELECT 1 FROM public.notifications WHERE id=notice_id)
      THEN RAISE EXCEPTION 'An unrelated authenticated user could read the refund notice'; END IF;
      RESET ROLE;
      PERFORM set_config('request.jwt.claim.sub',renter_id::text,true);
      SET LOCAL ROLE authenticated;
      UPDATE public.notifications SET read_at=clock_timestamp() WHERE id=notice_id;
      GET DIAGNOSTICS affected=ROW_COUNT;
      IF affected <> 1 THEN RAISE EXCEPTION 'The renter could not mark the return notice read'; END IF;
      BEGIN
        UPDATE public.notifications SET action_url='/dashboard' WHERE id=notice_id;
        RAISE EXCEPTION 'The renter could edit a system return link';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      BEGIN
        UPDATE public.notifications SET metadata=jsonb_build_object('event',event) WHERE user_id=fixture.renter_id
          AND entity_id=fixture.lease_id AND metadata->>'event'='lease_refund_authorized';
        RAISE EXCEPTION 'The renter could promote another inbox row to a refund return';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      BEGIN
        INSERT INTO public.notifications(user_id,user_role,type,title,message,entity_type,entity_id,metadata)
        VALUES (renter_id,'customer','system','Fake return','Fake return','lease',lease_id,jsonb_build_object('event',event));
        RAISE EXCEPTION 'The renter could insert a forged refund return';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      DELETE FROM public.notifications WHERE id=notice_id;
      GET DIAGNOSTICS affected=ROW_COUNT;
      IF affected <> 1 THEN RAISE EXCEPTION 'The renter could not dismiss the return notice'; END IF;
      RESET ROLE;
      PERFORM public.emit_lease_deposit_refund_return_notice(authorization_id);
      IF (SELECT count(*) FROM public.notifications AS notice
        WHERE notice.entity_id=fixture.lease_id AND notice.metadata->>'event'=event) <> 1
      THEN RAISE EXCEPTION 'Historical catch-up reissued a dismissed notification'; END IF;
      sections := sections+1;
    END IF;

    IF scenario='historical_due' THEN
      -- The final account tombstone removes a return notice that arrived after inbox cleanup.
      BEGIN
        UPDATE public.profiles AS profile SET email='erased-'||replace(renter_id::text,'-','')||'@erased.invalid',
          metadata=jsonb_build_object('erased_at',clock_timestamp()) WHERE profile.id=renter_id;
        IF EXISTS (SELECT 1 FROM public.notifications AS notice
            WHERE notice.user_id=fixture.renter_id AND notice.metadata->>'event'=event)
          OR NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_return_notice_marks AS mark
            WHERE mark.authorization_id=fixture.authorization_id)
        THEN RAISE EXCEPTION 'Erasure dropped the processed marker or retained the return notice'; END IF;
        RAISE SQLSTATE 'P7102';
      EXCEPTION WHEN SQLSTATE 'P7102' THEN NULL;
      END;
      sections := sections+1;
    END IF;
  END LOOP;

  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_RETURN_NOTICES_RESULT pass=% fail=0',sections;
END;
$test$;
