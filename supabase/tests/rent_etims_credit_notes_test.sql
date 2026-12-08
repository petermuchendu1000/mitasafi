DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  other_renter uuid := gen_random_uuid();
  tenancy uuid := gen_random_uuid();
  home uuid := gen_random_uuid();
  second_home uuid := gen_random_uuid();
  agreement uuid := gen_random_uuid();
  second_agreement uuid := gen_random_uuid();
  reviewed uuid := gen_random_uuid();
  second_reviewed uuid := gen_random_uuid();
  bill uuid := gen_random_uuid();
  second_bill uuid := gen_random_uuid();
  original uuid;
  second_original uuid;
  first_attempt uuid;
  paused_note uuid;
  partial_note uuid;
  full_note uuid;
  request_key uuid := gen_random_uuid();
  token uuid;
  lost_token uuid;
  note_result jsonb;
  snapshot jsonb;
  second_claim jsonb;
  observed_at constant timestamptz := statement_timestamp();
  today constant date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  current_period constant date := date_trunc('month',today::timestamp)::date;
  stamp timestamptz;
  passed integer := 0;
BEGIN
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  IF has_any_column_privilege('authenticated','public.rent_etims_credit_notes','SELECT,INSERT,UPDATE')
    OR has_table_privilege('service_role','public.rent_etims_credit_notes','INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','public.request_rent_etims_credit_note(uuid,uuid,text,numeric,text,uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.recheck_rent_etims_credit_note(uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.get_rent_etims_credit_note_document(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Credit notes can bypass owner or operator scope';
  END IF;
  passed := passed + 1;

  INSERT INTO auth.users (id,email) VALUES (owner_id,'credit-tax-owner@test.invalid'),(renter_id,'credit-tax-renter@test.invalid'),
    (other_owner,'credit-tax-other-owner@test.invalid'),(other_renter,'credit-tax-other-renter@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,renter_id,other_owner,other_renter);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(other_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
  VALUES (tenancy,owner_id,renter_id,'Synthetic tax tenant','+12025550197');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (home,owner_id,'CT-A','1br',1000.25,'KES'),(second_home,owner_id,'CT-B','1br',75,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (agreement,home,tenancy,owner_id,current_period-30,1000.25,'active'),
    (second_agreement,second_home,tenancy,owner_id,current_period-30,75,'active');
  INSERT INTO public.rent_etims_enrollments (id,lease_id,landlord_id,tenant_id,renter_id,account_key,item_key,active_from,verified_at,enabled)
  VALUES (reviewed,agreement,owner_id,tenancy,renter_id,'approved-tax-account','rent-item',today,observed_at,true),
    (second_reviewed,second_agreement,owner_id,tenancy,renter_id,'second-account','rent-item-2',today,observed_at,true);
  stamp := clock_timestamp();
  INSERT INTO public.rent_bills (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency,issued_at)
  VALUES (bill,agreement,owner_id,tenancy,home,current_period,today,today+2,1000.25,'KES',stamp),
    (second_bill,second_agreement,owner_id,tenancy,second_home,current_period,today,today+2,75,'KES',stamp);
  INSERT INTO public.payments (lease_id,amount,payment_type,payment_date,payment_method,period_year,period_month,status)
  VALUES (agreement,500,'rent',today,'cash',extract(year FROM today),extract(month FROM today),'confirmed');

  SET LOCAL ROLE service_role;
  PERFORM public.queue_rent_etims_invoices(20);
  snapshot := public.claim_rent_etims_invoices(20);
  SELECT item INTO note_result FROM jsonb_array_elements(snapshot) AS item WHERE item->>'bill_id' = bill::text;
  SELECT item INTO second_claim FROM jsonb_array_elements(snapshot) AS item WHERE item->>'bill_id' = second_bill::text;
  original := (note_result->>'id')::uuid;
  second_original := (second_claim->>'id')::uuid;
  note_result := public.finish_rent_etims_invoice(original,(note_result->>'token')::uuid,'issued','CT-ORIGINAL/1',today);
  IF note_result->>'state' IS DISTINCT FROM 'issued' THEN RAISE EXCEPTION 'Original fixture did not issue: %',note_result; END IF;
  IF public.request_rent_etims_credit_note(owner_id,original,'partial',1,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.get_landlord_rent_etims_credit_notes(other_owner,original) IS NOT NULL
    OR public.get_landlord_rent_etims_credit_notes(owner_id,original)->>'can_request_partial' IS DISTINCT FROM 'false'
    OR jsonb_array_length(public.claim_rent_etims_credit_notes(20)) <> 0 THEN
    RAISE EXCEPTION 'Optional tax credit gate did not stay closed by default: %',public.get_landlord_rent_etims_credit_notes(owner_id,original);
  END IF;
  RESET ROLE;
  UPDATE public.rent_etims_enrollments SET credit_notes_enabled = true WHERE id = reviewed;
  SET LOCAL ROLE service_role;
  IF public.request_rent_etims_credit_note(renter_id,original,'partial',1,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.request_rent_etims_credit_note(other_owner,original,'partial',1,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.request_rent_etims_credit_note(owner_id,original,'partial',1000.25,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'stale'
    OR public.request_rent_etims_credit_note(owner_id,original,'full',1000.24,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'stale'
    OR public.request_rent_etims_credit_note(owner_id,original,'partial',9.001,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Owner scope or remaining-value checks allowed an invalid correction';
  END IF;
  note_result := public.request_rent_etims_credit_note(owner_id,original,'partial',200.10,'agreed_reduction',request_key);
  first_attempt := (note_result->>'note_id')::uuid;
  IF note_result->>'outcome' IS DISTINCT FROM 'requested' OR first_attempt IS NULL
    OR public.request_rent_etims_credit_note(owner_id,original,'partial',200.10,'agreed_reduction',request_key) IS DISTINCT FROM note_result
    OR public.request_rent_etims_credit_note(owner_id,original,'partial',2,'billing_error',request_key)->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.request_rent_etims_credit_note(owner_id,original,'full',1000.25,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.get_landlord_rent_etims_credit_notes(owner_id,original)->>'can_request_full' IS DISTINCT FROM 'false'
    OR jsonb_array_length(public.get_tenant_rent_etims_credit_notes(renter_id,bill)->'notes') <> 0
    OR public.cancel_rent_etims_credit_note(other_owner,first_attempt)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.cancel_rent_etims_credit_note(owner_id,first_attempt)->>'outcome' IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'Consent replay, reservation or queued cancellation failed: %',note_result;
  END IF;
  RESET ROLE;
  passed := passed + 1;

  IF (SELECT public.rent_etims_credit_note_window(invoice,(today + interval '6 months')::date)
      FROM public.rent_etims_invoices AS invoice WHERE id = original) IS DISTINCT FROM true
    OR (SELECT public.rent_etims_credit_note_window(invoice,(today + interval '6 months')::date+1)
      FROM public.rent_etims_invoices AS invoice WHERE id = original) IS DISTINCT FROM false
    OR (SELECT public.rent_etims_credit_note_window(invoice,today-1)
      FROM public.rent_etims_invoices AS invoice WHERE id = original) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Standard approval window was not calculated from the official invoice date';
  END IF;
  SET LOCAL ROLE service_role;
  paused_note := (public.request_rent_etims_credit_note(owner_id,original,'partial',200.10,'agreed_reduction',gen_random_uuid())->>'note_id')::uuid;
  RESET ROLE;
  UPDATE public.rent_etims_enrollments SET credit_notes_enabled = false WHERE id = reviewed;
  SET LOCAL ROLE service_role;
  IF paused_note IS NULL OR jsonb_array_length(public.claim_rent_etims_credit_notes(20)) <> 0 THEN
    RAISE EXCEPTION 'Removed approval permitted an unsent correction to dispatch';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.rent_etims_credit_notes WHERE id = paused_note AND state = 'review'
      AND review_reason = 'approval_changed' AND dispatch_started_at IS NULL)
    OR public.recheck_rent_etims_credit_note(paused_note) IS NOT NULL THEN
    RAISE EXCEPTION 'An unsent correction was allowed to re-enter external handling';
  END IF;
  UPDATE public.rent_etims_enrollments SET credit_notes_enabled = true WHERE id = reviewed;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  note_result := public.request_rent_etims_credit_note(owner_id,original,'partial',200.10,'agreed_reduction',gen_random_uuid());
  partial_note := (note_result->>'note_id')::uuid;
  note_result := public.claim_rent_etims_credit_notes(20)->0;
  lost_token := (note_result->>'token')::uuid;
  IF note_result->>'operation' IS DISTINCT FROM 'issue' OR note_result->>'id' IS DISTINCT FROM partial_note::text
    OR note_result->>'original_invoice_number' IS DISTINCT FROM 'CT-ORIGINAL/1'
    OR note_result->>'original_issued_on' IS DISTINCT FROM today::text
    OR note_result->>'account_key' IS DISTINCT FROM 'approved-tax-account' OR note_result->>'item_key' IS DISTINCT FROM 'rent-item'
    OR (note_result->>'amount')::numeric IS DISTINCT FROM 200.10
    OR public.cancel_rent_etims_credit_note(owner_id,partial_note)->>'outcome' IS DISTINCT FROM 'conflict'
    OR jsonb_array_length(public.claim_rent_etims_credit_notes(20)) <> 0 THEN
    RAISE EXCEPTION 'Dispatch did not preserve exact correction terms or one permitted send: %',note_result;
  END IF;
  RESET ROLE;
  UPDATE public.rent_etims_credit_notes SET claim_until = observed_at-interval '1 minute',next_check_at = observed_at-interval '1 minute'
  WHERE id = partial_note;
  UPDATE public.rent_etims_enrollments SET credit_notes_enabled = false WHERE id = reviewed;
  SET LOCAL ROLE service_role;
  note_result := public.claim_rent_etims_credit_notes(20)->0;
  token := (note_result->>'token')::uuid;
  IF note_result->>'operation' IS DISTINCT FROM 'check' OR note_result->>'id' IS DISTINCT FROM partial_note::text
    OR token IS NULL OR token = lost_token OR public.finish_rent_etims_credit_note(partial_note,lost_token,'issued','CT-CANCELLED',today) IS NOT NULL
    OR public.finish_rent_etims_credit_note(partial_note,token,'issued','CT-ORIGINAL/1',today)->>'state' IS DISTINCT FROM 'review' THEN
    RAISE EXCEPTION 'Unknown prior dispatch was repeated, or allowed duplicate original document evidence: %',note_result;
  END IF;
  RESET ROLE;
  UPDATE public.rent_etims_enrollments SET credit_notes_enabled = true WHERE id = reviewed;
  SET LOCAL ROLE service_role;
  IF public.request_rent_etims_credit_note(owner_id,original,'full',1000.25,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.get_rent_etims_credit_note_document(renter_id,partial_note) IS NOT NULL THEN
    RAISE EXCEPTION 'Potentially dispatched review released its slot or exposed undocumented credit';
  END IF;
  RESET ROLE;
  IF public.recheck_rent_etims_credit_note(partial_note)->>'state' IS DISTINCT FROM 'processing'
    OR public.recheck_rent_etims_credit_note(first_attempt) IS NOT NULL THEN
    RAISE EXCEPTION 'Operations could not reopen only submitted reviews';
  END IF;
  SET LOCAL ROLE service_role;
  note_result := public.claim_rent_etims_credit_notes(20)->0;
  IF note_result->>'operation' IS DISTINCT FROM 'check' OR (note_result->>'id')::uuid IS DISTINCT FROM partial_note
    OR public.finish_rent_etims_credit_note(partial_note,(note_result->>'token')::uuid,'issued','CT-NOTE/1',today,'KRA-CODE')
      ->>'state' IS DISTINCT FROM 'issued' THEN
    RAISE EXCEPTION 'Operator recheck dispatched a second request or could not recover evidence: %',note_result;
  END IF;
  RESET ROLE;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  snapshot := public.get_landlord_rent_etims_credit_notes(owner_id,original);
  IF (snapshot->>'remaining')::numeric IS DISTINCT FROM 800.15 OR snapshot->>'can_request_partial' IS DISTINCT FROM 'false'
    OR snapshot->>'can_request_full' IS DISTINCT FROM 'true' OR snapshot->'invoice'->>'invoice_number' IS DISTINCT FROM 'CT-ORIGINAL/1'
    OR jsonb_array_length(public.get_tenant_rent_etims_credit_notes(renter_id,bill)->'notes') <> 1
    OR public.request_rent_etims_credit_note(owner_id,original,'partial',1,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.request_rent_etims_credit_note(owner_id,original,'full',1000.25,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'stale'
    OR public.finish_rent_etims_invoice(second_original,(second_claim->>'token')::uuid,'issued','CT-NOTE/1',today)->>'state' IS DISTINCT FROM 'review' THEN
    RAISE EXCEPTION 'Prior partial was not conserved or its Control Unit number could be reused: %',snapshot;
  END IF;
  note_result := public.request_rent_etims_credit_note(owner_id,original,'full',800.15,'billing_error',gen_random_uuid());
  full_note := (note_result->>'note_id')::uuid;
  note_result := public.claim_rent_etims_credit_notes(20)->0;
  IF note_result->>'operation' IS DISTINCT FROM 'issue' OR (note_result->>'id')::uuid IS DISTINCT FROM full_note
    OR public.finish_rent_etims_credit_note(full_note,(note_result->>'token')::uuid,'issued','CT-NOTE/2',today)->>'state' IS DISTINCT FROM 'issued' THEN
    RAISE EXCEPTION 'Approved full correction of remainder failed: %',note_result;
  END IF;
  snapshot := public.get_landlord_rent_etims_credit_notes(owner_id,original);
  IF (snapshot->>'remaining')::numeric IS DISTINCT FROM 0 OR snapshot->>'can_request_full' IS DISTINCT FROM 'false'
    OR public.get_rent_etims_credit_note_document(renter_id,full_note)->>'note_number' IS DISTINCT FROM 'CT-NOTE/2'
    OR public.get_rent_etims_credit_note_document(other_owner,full_note) IS NOT NULL
    OR public.get_tenant_rent_etims_credit_notes(other_renter,bill) IS NOT NULL
    OR public.request_rent_etims_credit_note(owner_id,original,'full',800.15,'billing_error',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Final credit did not consume the invoice room with private official evidence: %',snapshot;
  END IF;
  RESET ROLE;
  passed := passed + 1;

  UPDATE public.tenants SET user_id = other_renter WHERE id = tenancy;
  SET LOCAL ROLE service_role;
  IF public.get_tenant_rent_etims_credit_notes(other_renter,bill) IS NOT NULL
    OR public.get_rent_etims_credit_note_document(renter_id,full_note) IS NOT NULL
    OR public.get_rent_etims_credit_note_document(owner_id,full_note)->>'id' IS DISTINCT FROM full_note::text THEN
    RAISE EXCEPTION 'Changed linked tenant incorrectly got prior tax evidence';
  END IF;
  RESET ROLE;
  IF (SELECT sum(amount) FROM public.rent_etims_credit_notes WHERE invoice_id = original AND state = 'issued') IS DISTINCT FROM 1000.25
    OR (SELECT amount FROM public.rent_etims_invoices WHERE id = original) IS DISTINCT FROM 1000.25
    OR (SELECT sum(amount) FROM public.payments WHERE lease_id = agreement) IS DISTINCT FROM 500
    OR EXISTS (SELECT 1 FROM public.rent_credit_lots WHERE lease_id = agreement) THEN
    RAISE EXCEPTION 'Tax credit changed the original invoice, cash or rent credit ledger';
  END IF;
  BEGIN
    UPDATE public.rent_etims_credit_notes SET amount = 10 WHERE id = full_note;
    RAISE EXCEPTION 'Issued credit note amount was mutable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RAISE EXCEPTION 'RENT_ETIMS_CREDIT_NOTES_RESULT pass=% fail=0',passed+1;
END;
$test$;
