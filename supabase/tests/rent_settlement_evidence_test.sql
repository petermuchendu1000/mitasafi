DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  tenant_fixture uuid := gen_random_uuid();
  unit_fixture uuid := gen_random_uuid();
  lease_fixture uuid := gen_random_uuid();
  channel uuid := gen_random_uuid();
  new_channel uuid := gen_random_uuid();
  other_channel uuid := gen_random_uuid();
  bank_feed uuid := gen_random_uuid();
  paybill_feed uuid := gen_random_uuid();
  other_feed uuid := gen_random_uuid();
  rotated_feed uuid := gen_random_uuid();
  stable_entry uuid;
  late_entry uuid;
  posted_this_month uuid;
  second_attempt uuid;
  provider_one uuid := gen_random_uuid();
  provider_two uuid := gen_random_uuid();
  provider_three uuid := gen_random_uuid();
  observed_at constant timestamptz := statement_timestamp();
  today constant date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  current_month constant date := date_trunc('month',today::timestamp)::date;
  previous_month constant date := (current_month - interval '1 month')::date;
  previous_day constant date := current_month-1;
  yr constant integer := EXTRACT(YEAR FROM today);
  mn constant integer := EXTRACT(MONTH FROM today);
  bill uuid;
  verdict jsonb;
  second_reference text;
  third_reference text;
  passed integer := 0;
BEGIN
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  IF has_table_privilege('anon','public.rent_settlement_entries','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','public.rent_settlement_matches','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role','public.rent_settlement_sources','INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role','public.rent_settlement_entries','INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','public.ingest_rent_settlement_entry(uuid,text,date,numeric,text,text)','EXECUTE')
    OR has_function_privilege('service_role','public.match_rent_settlement_entry(uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.ingest_rent_settlement_entry(uuid,text,date,numeric,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'The statement feed can bypass source verification or modify evidence directly';
  END IF;
  passed := passed + 1;

  INSERT INTO auth.users (id,email) VALUES (owner_id,'settlement-owner@test.invalid'),
    (other_owner,'settlement-other-owner@test.invalid'),(renter_id,'settlement-renter@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,other_owner,renter_id);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(other_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
  VALUES (tenant_fixture,owner_id,renter_id,'Settlement synthetic tenant','+12025550198');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (unit_fixture,owner_id,'S1','1br',10000,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (lease_fixture,unit_fixture,tenant_fixture,owner_id,today-20,10000,'active');
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
  VALUES (owner_id,channel,true,observed_at-interval '2 days'),(other_owner,other_channel,true,observed_at-interval '2 days');
  BEGIN
    INSERT INTO public.rent_settlement_sources (landlord_id,channel_id,kind,label,enabled,verified_at)
    VALUES (other_owner,channel,'bank','Wrong owner feed',true,observed_at);
    RAISE EXCEPTION 'Provisioning reused another landlord destination';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.rent_settlement_sources (id,landlord_id,channel_id,kind,label,enabled,verified_at,accept_from)
  VALUES (bank_feed,owner_id,channel,'bank','Verified bank feed',true,observed_at,today-1),
    (paybill_feed,owner_id,channel,'paybill','Verified Paybill feed',true,observed_at,today-1),
    (other_feed,other_owner,other_channel,'bank','Other portfolio feed',true,observed_at,today-1);
  BEGIN
    UPDATE public.rent_settlement_sources SET kind = 'paybill' WHERE id = bank_feed;
    RAISE EXCEPTION 'Provisioning could relabel bank entries as Paybill evidence';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  PERFORM public.activate_landlord_rent_billing(owner_id,current_month);
  verdict := public.get_tenant_rent_bill_checkout(renter_id,lease_fixture);
  bill := (verdict->>'bill_id')::uuid;
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,yr,mn,bill,10000,1200.51,'0712000300');
  IF verdict->>'outcome' IS DISTINCT FROM 'created' THEN RAISE EXCEPTION 'Fixture rent payment unavailable: %',verdict; END IF;
  verdict := public.apply_tenant_rent_payment(provider_one,verdict->>'merchant_reference','SUCCESS',1200.51,'KES','BANKRENT01',observed_at,channel);
  IF verdict->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Fixture receipt unavailable: %',verdict; END IF;
  verdict := public.ingest_rent_settlement_entry(bank_feed,'BANK.2026-A',today,1200.51,'KES',' bankrent01 ');
  stable_entry := (verdict->>'id')::uuid;
  IF verdict->>'outcome' IS DISTINCT FROM 'accepted' OR stable_entry IS NULL
    OR public.ingest_rent_settlement_entry(bank_feed,'BANK.2026-A',today,1200.51,'KES','BANKRENT01')->>'outcome' IS DISTINCT FROM 'duplicate'
    OR public.ingest_rent_settlement_entry(bank_feed,'BANK.2026-A',today,1200.52,'KES','BANKRENT01')->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.ingest_rent_settlement_entry(bank_feed,'BANK.2026-A',today,1200.51,'KES','BANKRENT01')->>'id' IS DISTINCT FROM stable_entry::text
    OR public.ingest_rent_settlement_entry(paybill_feed,'PAYBILL-01',today,1200.51,'KES','BANKRENT01')->>'outcome' IS DISTINCT FROM 'accepted' THEN
    RAISE EXCEPTION 'Feed replay, conflicting replay, or independent Paybill evidence did not preserve identity';
  END IF;
  PERFORM public.ingest_rent_settlement_entry(bank_feed,'BANK-DUPLICATE',today,1200.51,'KES','BANKRENT01');
  PERFORM public.ingest_rent_settlement_entry(bank_feed,'AMOUNT-DOESNT-MATCH',today,1200.52,'KES','BANKRENT01');
  PERFORM public.ingest_rent_settlement_entry(bank_feed,'DATE-DOESNT-MATCH',today-1,1200.51,'KES','BANKRENT01');
  PERFORM public.ingest_rent_settlement_entry(bank_feed,'MISSING-RECEIPT',today,1200.51,'KES');
  PERFORM public.ingest_rent_settlement_entry(other_feed,'NOT-MY-RECEIPT',today,1200.51,'KES','BANKRENT01');
  RESET ROLE;
  IF (SELECT count(*) FROM public.rent_settlement_matches) <> 2
    OR (SELECT count(*) FROM public.rent_settlement_entry_conflicts WHERE entry_id = stable_entry) <> 1
    OR (SELECT array_agg(review.reason ORDER BY review.reason) FROM public.rent_settlement_entry_review AS review)
      IS DISTINCT FROM ARRAY['amount_mismatch','date_mismatch','duplicate_claim','missing_receipt','receipt_out_of_scope']
    OR (SELECT amount FROM public.rent_settlement_entries WHERE id = stable_entry) IS DISTINCT FROM 1200.51 THEN
    RAISE EXCEPTION 'Scoped statement evidence did not separate exact matches from safe exceptions';
  END IF;
  IF (SELECT count(*) FROM public.payments WHERE lease_id = lease_fixture) <> 1
    OR (SELECT amount FROM public.payments WHERE lease_id = lease_fixture) IS DISTINCT FROM 1200.51
    OR EXISTS (SELECT 1 FROM public.rent_credit_lots WHERE lease_id = lease_fixture) THEN
    RAISE EXCEPTION 'Statement evidence posted or adjusted cash, balances or credits';
  END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  IF public.ingest_rent_settlement_entry(gen_random_uuid(),'UNKNOWN',today,1,'KES')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.ingest_rent_settlement_entry(bank_feed,'Future',today+1,1,'KES')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.ingest_rent_settlement_entry(bank_feed,'Past scope',today-2,1,'KES')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.ingest_rent_settlement_entry(bank_feed,'Decimal',today,1.001,'KES')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.ingest_rent_settlement_entry(bank_feed,'BadCurrency',today,1,'USD')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.ingest_rent_settlement_entry(bank_feed,'EmptyCode',today,1,'KES','')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.ingest_rent_settlement_entry(bank_feed,'NaN',today,'NaN','KES')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.ingest_rent_settlement_entry(bank_feed,'NoCredit',today,0,'KES')->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Unverified, invalid or out-of-window evidence was accepted';
  END IF;
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,yr,mn,bill,8799.49,2212.25,'0712000300');
  second_reference := verdict->>'merchant_reference';
  second_attempt := (verdict->>'attempt_id')::uuid;
  verdict := public.ingest_rent_settlement_entry(bank_feed,'BEFORE-PAYMENT',today,2212.25,'KES','BANKRENT02');
  late_entry := (verdict->>'id')::uuid;
  IF verdict->>'outcome' IS DISTINCT FROM 'accepted' OR late_entry IS NULL THEN RAISE EXCEPTION 'Late evidence fixture failed: %',verdict; END IF;
  RESET ROLE;
  IF (SELECT reason FROM public.rent_settlement_entry_review WHERE entry_id = late_entry) IS DISTINCT FROM 'unmatched_receipt'
    OR (SELECT next_check_at - checked_at FROM public.rent_settlement_entry_review WHERE entry_id = late_entry)
      IS DISTINCT FROM interval '15 minutes' THEN
    RAISE EXCEPTION 'Unmatched bank entry could not be recovered';
  END IF;
  UPDATE public.rent_settlement_entries SET recorded_at = observed_at - interval '48 hours' WHERE id = late_entry;
  PERFORM public.match_rent_settlement_entry(late_entry);
  IF (SELECT next_check_at - checked_at FROM public.rent_settlement_entry_review WHERE entry_id = late_entry)
      IS DISTINCT FROM interval '1 hour' THEN
    RAISE EXCEPTION 'An unmatched two-day-old entry was retried too often';
  END IF;
  UPDATE public.rent_settlement_entries SET recorded_at = observed_at - interval '192 hours' WHERE id = late_entry;
  PERFORM public.match_rent_settlement_entry(late_entry);
  IF (SELECT next_check_at - checked_at FROM public.rent_settlement_entry_review WHERE entry_id = late_entry)
      IS DISTINCT FROM interval '24 hours' THEN
    RAISE EXCEPTION 'An old unmatched entry did not use bounded daily recovery';
  END IF;
  UPDATE public.rent_settlement_sources SET enabled = false WHERE id = bank_feed;
  UPDATE public.rent_settlement_entry_review SET next_check_at = observed_at - interval '1 second' WHERE entry_id = late_entry;
  SET LOCAL ROLE service_role;
  verdict := public.apply_tenant_rent_payment(provider_two,second_reference,'SUCCESS',2212.25,'KES','BANKRENT02',observed_at,channel);
  IF verdict->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Late authoritative Palpluss receipt failed: %',verdict; END IF;
  verdict := public.reconcile_rent_settlement_entries(1);
  IF verdict->>'checked' IS DISTINCT FROM '1' OR verdict->>'matched' IS DISTINCT FROM '1'
    OR verdict->>'remaining' IS DISTINCT FROM 'false'
    OR public.ingest_rent_settlement_entry(bank_feed,'DISABLED',today,42,'KES')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.ingest_rent_settlement_entry(bank_feed,'BEFORE-PAYMENT',today,2212.25,'KES','BANKRENT02')->>'outcome'
      IS DISTINCT FROM 'duplicate' THEN
    RAISE EXCEPTION 'Late receipt retry or disabled historical source did not behave safely: %',verdict;
  END IF;
  RESET ROLE;
  IF (SELECT attempt_id FROM public.rent_settlement_matches WHERE entry_id = late_entry) IS DISTINCT FROM second_attempt
    OR EXISTS (SELECT 1 FROM public.rent_settlement_entry_review WHERE entry_id = late_entry) THEN
    RAISE EXCEPTION 'Retry did not complete the late scoped match';
  END IF;
  passed := passed + 1;

  UPDATE public.landlord_palpluss_channels SET channel_id = new_channel WHERE landlord_id = owner_id;
  INSERT INTO public.rent_settlement_sources (id,landlord_id,channel_id,kind,label,enabled,verified_at,accept_from)
  VALUES (rotated_feed,owner_id,new_channel,'bank','New bank feed',true,observed_at,today-1);
  SET LOCAL ROLE service_role;
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,yr,mn,bill,6587.24,1000,'0712000300');
  third_reference := verdict->>'merchant_reference';
  PERFORM public.apply_tenant_rent_payment(provider_three,third_reference,'SUCCESS',1000,'KES','BANKRENT03',observed_at,new_channel);
  PERFORM public.ingest_rent_settlement_entry(rotated_feed,'OLD-CHANNEL-CODE',today,1200.51,'KES','BANKRENT01');
  PERFORM public.ingest_rent_settlement_entry(paybill_feed,'NEW-CHANNEL-CODE',today,1000,'KES','BANKRENT03');
  PERFORM public.ingest_rent_settlement_entry(rotated_feed,'NEW-CHANNEL-OK',today,1000,'KES','BANKRENT03');
  RESET ROLE;
  IF (SELECT count(*) FROM public.rent_settlement_matches) <> 4 OR
    (SELECT count(*) FROM public.rent_settlement_entry_review WHERE reason = 'receipt_out_of_scope') <> 3 OR
    (SELECT sum(amount) FROM public.payments WHERE lease_id = lease_fixture) IS DISTINCT FROM 4412.76 THEN
    RAISE EXCEPTION 'Channel rotation rewrote historical matches or matched a cross-channel receipt';
  END IF;
  passed := passed + 1;

  IF to_regprocedure('public.get_landlord_rent_settlements(uuid,date,integer,integer)') IS NOT NULL THEN
    -- A legitimate prior-month receipt posts this month. Leave both source
    -- dates visible and ensure they are queried from different date buckets.
    UPDATE public.tenant_rent_receipts SET paid_on = previous_day WHERE receipt = 'BANKRENT01';
    SELECT id INTO posted_this_month FROM public.rent_settlement_entries WHERE source_id = bank_feed
      AND external_id = 'BANK.2026-A';
    SET LOCAL ROLE service_role;
    verdict := public.get_landlord_rent_settlements(owner_id,current_month,1,1);
    IF verdict->>'month' IS DISTINCT FROM current_month::text OR verdict->>'count' IS DISTINCT FROM '2'
      OR jsonb_array_length(verdict->'rows') <> 1
      OR (verdict->'totals'->>'collected')::numeric IS DISTINCT FROM 3212.25
      OR (verdict->'feed'->>'bank_matched_amount')::numeric IS DISTINCT FROM 3212.25
      OR (verdict->'feed'->>'exceptions')::integer <= (verdict->'feed'->>'unmatched')::integer
      OR (verdict->'feed'->>'paybill_matched_amount')::numeric IS DISTINCT FROM 1200.51
      OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(verdict->'exceptions') AS exception
        WHERE exception->>'entry_id' = posted_this_month::text AND exception->>'reason' = 'provider_id_conflict') THEN
      RAISE EXCEPTION 'Report counted statement evidence as duplicate cash, omitted exceptions or paged totals: %',verdict;
    END IF;
    verdict := public.get_landlord_rent_settlements(owner_id,previous_month);
    IF (verdict->'totals'->>'collected')::numeric IS DISTINCT FROM 1200.51
      OR verdict->'feed'->>'bank_matched' IS DISTINCT FROM '0'
      OR verdict->'rows'->0->>'bank_posted_on' IS DISTINCT FROM today::text
      OR verdict->'rows'->0->>'needs_attention' IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'Prior month report moved cash to its bank posting month: %',verdict;
    END IF;
    verdict := public.get_landlord_rent_settlements(other_owner,current_month);
    IF verdict->>'count' IS DISTINCT FROM '0' OR verdict->'exceptions'->0->>'reason' IS DISTINCT FROM 'unmatched_receipt'
      OR jsonb_array_length(verdict->'exceptions') <> 1 THEN
      RAISE EXCEPTION 'Scoped owner report showed another landlord data or leaked receipt ownership: %',verdict;
    END IF;
    BEGIN
      PERFORM public.get_landlord_rent_settlements(renter_id,current_month);
      RAISE EXCEPTION 'A tenant requested landlord settlement evidence';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM public.get_landlord_rent_settlements(owner_id,(current_month + interval '1 month')::date);
      RAISE EXCEPTION 'A future month passed the report date guard';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    RESET ROLE;
    passed := passed + 1;
  END IF;
  RAISE EXCEPTION 'RENT_SETTLEMENT_EVIDENCE_RESULT pass=% fail=0', passed;
END;
$test$;
