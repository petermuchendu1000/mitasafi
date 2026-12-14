DO $$
<<provider_payout_dispatch_test>>
DECLARE
  admin_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  provider_record uuid;
  payout_id uuid;
  approved_payout_id uuid;
  blocked_payout_id uuid;
  conflict_payout_id uuid;
  rejected_payout_id uuid;
  first_reversal_id uuid;
  cancelled_payout_id uuid;
  receipt_payout_id uuid;
  booking_record uuid;
  booking_payment uuid;
  incoming_transaction uuid := gen_random_uuid();
  merchant uuid := gen_random_uuid();
  channel uuid := gen_random_uuid();
  sender_key uuid := gen_random_uuid();
  reader_key uuid := gen_random_uuid();
  debit uuid := gen_random_uuid();
  transaction uuid := gen_random_uuid();
  approval uuid := gen_random_uuid();
  claim uuid;
  version_at timestamptz;
  started_at timestamptz;
  row_data jsonb;
  proof jsonb;
  phone constant text := '254700005721';
BEGIN
  IF has_table_privilege('service_role','public.provider_payout_dispatches','SELECT,INSERT,UPDATE')
    OR has_function_privilege('authenticated','public.get_provider_payout_dispatch(uuid,uuid,boolean)','EXECUTE')
    OR has_function_privilege('anon','public.claim_provider_payout_dispatch(uuid,uuid,uuid,uuid,boolean,integer)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.claim_provider_payout_dispatch(uuid,uuid,uuid,uuid,boolean,integer)','EXECUTE')
  THEN RAISE EXCEPTION 'Payout dispatch grants expose the private queue or worker'; END IF;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email,phone,phone_confirmed_at)
  VALUES (admin_user,'payout-dispatch-admin@test.invalid',NULL,NULL),
    (provider_user,'payout-dispatch-provider@test.invalid',phone,statement_timestamp() - interval '1 second');
  INSERT INTO public.profiles(id,email) VALUES (admin_user,'payout-dispatch-admin@test.invalid'),
    (provider_user,'payout-dispatch-provider@test.invalid');
  PERFORM public.grant_admin_role(admin_user,'Provider dispatch fixture');
  INSERT INTO public.service_providers(user_id,business_name,is_active,is_verified,wallet_balance,total_earnings)
  VALUES (provider_user,'Provider dispatch fixture',true,true,2500,2500) RETURNING id INTO provider_record;

  SET LOCAL ROLE service_role;
  payout_id := (public.request_provider_payout(provider_record,450,'mpesa','0700 005 721','PO-PAYOUTDISPATCH1')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts AS payout WHERE payout.id = payout_id;
  IF public.queue_provider_payout_dispatch(payout_id,provider_user,version_at,merchant,channel,sender_key,reader_key)->>'outcome' <> 'unavailable'
    OR public.queue_provider_payout_dispatch(payout_id,admin_user,version_at - interval '1 second',merchant,channel,sender_key,reader_key)->>'outcome' <> 'stale'
    OR public.queue_provider_payout_dispatch(payout_id,admin_user,version_at,merchant,channel,sender_key,reader_key)->>'outcome' <> 'queued'
  THEN RAISE EXCEPTION 'Dispatch authorization skipped the admin or optimistic version check'; END IF;

  row_data := public.get_provider_payout_dispatch(payout_id,provider_user);
  IF row_data->>'reference' IS DISTINCT FROM ('PW-' || payout_id::text) OR row_data->>'last_four' IS DISTINCT FROM '5721'
    OR row_data ? 'approval_id' OR row_data::text LIKE ('%' || phone || '%')
    OR public.get_provider_payout_dispatch(payout_id,provider_user,true) IS NOT NULL
    OR public.get_provider_payout_dispatches(ARRAY[payout_id],admin_user) <> '[]'::jsonb
  THEN RAISE EXCEPTION 'Payout projection includes private info or a different provider payout'; END IF;

  IF public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key)->'jobs' <> '[]'::jsonb
    OR public.claim_provider_payout_dispatch(merchant,channel,sender_key,gen_random_uuid(),true)->'jobs' <> '[]'::jsonb
  THEN RAISE EXCEPTION 'Dispatch ignored the initiation switch or immutable key binding'; END IF;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,true)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  IF row_data->>'kind' IS DISTINCT FROM 'dispatch' OR row_data->>'payout_id' IS DISTINCT FROM payout_id::text
    OR row_data ? 'phone' OR row_data->>'queued_at' IS NULL
    OR public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,true)->'jobs' <> '[]'::jsonb
  THEN RAISE EXCEPTION 'Queued dispatch handed out a second lease or leaked its destination'; END IF;
  IF public.record_provider_payout_receipt(payout_id,merchant,transaction,channel,450,phone,'QAE7P0Y001',
    clock_timestamp(),clock_timestamp()) <> 'ignored'
  THEN RAISE EXCEPTION 'A callback could bind a request before initiation'; END IF;

  row_data := public.begin_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim);
  started_at := (row_data->>'started_at')::timestamptz;
  IF row_data->>'phone' IS DISTINCT FROM phone OR row_data->>'outcome' IS DISTINCT FROM 'sending'
    OR public.begin_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim)->>'outcome' <> 'stale'
  THEN RAISE EXCEPTION 'The same claim can initiate twice or it used an unverified destination'; END IF;

  IF has_table_privilege('service_role','public.provider_payout_receipts','SELECT')
    OR has_function_privilege('authenticated','public.get_provider_payout_receipt(uuid,uuid,uuid)','EXECUTE')
    OR public.record_provider_payout_receipt(payout_id,gen_random_uuid(),transaction,channel,450,phone,'QAE7P0Y001',started_at,started_at) <> 'ignored'
    OR public.record_provider_payout_receipt(payout_id,merchant,transaction,channel,450,'254700005720','QAE7P0Y001',started_at,started_at) <> 'ignored'
    OR public.record_provider_payout_receipt(payout_id,merchant,transaction,channel,450,phone,'QAE7P0Y001',started_at,started_at) <> 'recorded'
    OR public.record_provider_payout_receipt(payout_id,merchant,transaction,channel,450,phone,'QAE7P0Y001',started_at,started_at) <> 'duplicate'
  THEN RAISE EXCEPTION 'Signed receipt callback authorization or deduplication failed'; END IF;
  IF public.get_provider_payout_receipt(payout_id,merchant,transaction)->>'receipt' IS DISTINCT FROM 'QAE7P0Y001'
    OR NOT (public.get_provider_payout_receipt(payout_id,merchant,gen_random_uuid())->>'conflict')::boolean
    OR NOT EXISTS (SELECT FROM public.provider_payouts WHERE id = payout_id AND status = 'processing' AND mpesa_receipt_number IS NULL)
    OR NOT EXISTS (SELECT FROM public.service_providers WHERE id = provider_record AND wallet_balance = 2050)
  THEN RAISE EXCEPTION 'Signed receipt lookup was not immutable and isolated from payout settlement'; END IF;

  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts AS payout WHERE payout.id = payout_id;
  IF public.cancel_provider_payout_dispatch(payout_id,admin_user,version_at)->>'outcome' NOT IN ('unavailable','stale') THEN
    RAISE EXCEPTION 'A locally started transfer could be cancelled to manual review'; END IF;
  BEGIN
    PERFORM public.review_provider_payout(payout_id,admin_user,version_at,'record_no_transfer',
      'Manual review raced with the automated payout','QA-AUTO-HOLD1',450,'5721',true);
    RAISE EXCEPTION 'Manual review released a started automatic payout';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;

  RESET ROLE;
  UPDATE public.provider_payout_dispatches AS job SET claim_until = clock_timestamp() - interval '1 second'
  WHERE job.payout_id = provider_payout_dispatch_test.payout_id;
  SET LOCAL ROLE service_role;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,false)->'jobs'->0;
  IF row_data->>'kind' IS DISTINCT FROM 'evidence' OR row_data->>'claim_token' IS NOT DISTINCT FROM claim::text
  THEN RAISE EXCEPTION 'An interrupted send was not reclaimed as read-only evidence'; END IF;
  claim := (row_data->>'claim_token')::uuid;
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim,'not_sent',NULL,
    jsonb_build_object('source','gateway_rejection','merchant_id',merchant,'channel_id',channel,'reference','PW-' || payout_id::text,
      'status',402,'code','INSUFFICIENT_SERVICE_BALANCE','amount',450))->>'outcome' <> 'evidence_mismatch'
  THEN RAISE EXCEPTION 'A read-only recovery claim could close a payout using dispatch-only rejection proof'; END IF;
  proof := jsonb_build_object('merchant_id',merchant,'transaction_id',transaction,'reference','PW-' || payout_id::text,
    'phone',phone,'amount',450,'currency','KES','status','SUCCESS','created_at',started_at,
    'occurred_at',started_at,'receipt','QAE7P0Y001','debit_id',debit,'debit_at',started_at);
  INSERT INTO public.bookings(customer_id,provider_id,service_id,service_type_id,booking_flow_type,status,
    agreed_price,estimated_duration_minutes,pricing_snapshot,currency)
  SELECT admin_user,provider_record,id,service_type_id,'standard','submitted',1000,60,'{"total":1000}','KES'
  FROM public.services WHERE slug = 'standard-house-cleaning' RETURNING id INTO booking_record;
  INSERT INTO public.booking_payments(booking_id,payer_id,provider_id,amount,platform_fee,provider_amount,status,
    payment_method,idempotency_key,collection_gateway,palpluss_reference,palpluss_channel_id,palpluss_transaction_id)
  VALUES (booking_record,admin_user,provider_record,1000,100,900,'failed','mpesa','dispatch-proof-check-1','palpluss','BABCDEF12341',channel,incoming_transaction),
    (booking_record,admin_user,provider_record,1000,100,900,'failed','mpesa','dispatch-proof-check-2','palpluss','BABCDEF12342',channel,NULL);
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim,'completed',NULL,
    proof || jsonb_build_object('transaction_id',incoming_transaction))->>'outcome' <> 'conflict'
  THEN RAISE EXCEPTION 'A booking charge could be reused as outward payout evidence'; END IF;
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim,'completed',NULL,
    proof || '{"phone":"254700005720"}')->>'outcome' <> 'evidence_mismatch'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim,'completed',NULL,
    proof || '{"amount":451}')->>'outcome' <> 'evidence_mismatch'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim,'completed',NULL,proof)->>'state' <> 'paid'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim,'completed',NULL,proof)->>'outcome' <> 'duplicate'
  THEN RAISE EXCEPTION 'Settlement proof ignored a mismatch or replayed a successful settlement'; END IF;
  SELECT id INTO STRICT booking_payment FROM public.booking_payments WHERE idempotency_key = 'dispatch-proof-check-2';
  BEGIN
    UPDATE public.booking_payments SET palpluss_transaction_id = transaction WHERE id = booking_payment;
    RAISE EXCEPTION 'An automatic payout transaction could be reused for an incoming booking';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  RESET ROLE;
  UPDATE public.provider_payout_dispatches AS job SET paid_at = clock_timestamp() - interval '40 days',next_attempt_at = clock_timestamp()
  WHERE job.payout_id = provider_payout_dispatch_test.payout_id;
  SET LOCAL ROLE service_role;
  IF public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,false)->'jobs' <> '[]'::jsonb THEN
    RAISE EXCEPTION 'Old paid rows were still triggering unrestricted reconciliation scans'; END IF;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts AS payout WHERE payout.id = payout_id;
  IF public.request_provider_payout_recheck(payout_id,admin_user,version_at)->>'outcome' <> 'queued'
    OR public.request_provider_payout_recheck(payout_id,admin_user,version_at)->>'outcome' <> 'stale'
  THEN RAISE EXCEPTION 'The manual evidence recheck ignored version or age handling'; END IF;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,false)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  IF row_data->>'kind' IS DISTINCT FROM 'evidence' THEN RAISE EXCEPTION 'Paid recheck tried to initiate another payout'; END IF;

  proof := proof || jsonb_build_object('status','REVERSED','credit_id',gen_random_uuid(),'credit_at',clock_timestamp());
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim,'returned',NULL,
    proof - 'credit_id')->>'outcome' <> 'evidence_mismatch'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim,'returned',NULL,proof)->>'state' <> 'returned'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,payout_id,claim,'returned',NULL,proof)->>'outcome' <> 'duplicate'
  THEN RAISE EXCEPTION 'Reversal proof accepted a missing credit or failed to settle'; END IF;
  IF NOT EXISTS (SELECT FROM public.provider_payouts WHERE id = payout_id AND status = 'failed' AND mpesa_receipt_number = 'QAE7P0Y001')
    OR NOT EXISTS (SELECT FROM public.service_providers WHERE id = provider_record AND wallet_balance = 2500 AND total_earnings = 2500)
  THEN RAISE EXCEPTION 'The late reversal credited incorrect funds or overwrote financial history'; END IF;

  approved_payout_id := (public.request_provider_payout(provider_record,200,'mpesa',phone,'PO-PAYOUTDISPATCH2')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = approved_payout_id;
  IF public.queue_provider_payout_dispatch(approved_payout_id,admin_user,version_at,merchant,channel,sender_key,reader_key)->>'outcome' <> 'queued'
  THEN RAISE EXCEPTION 'Could not queue approval fixture payout'; END IF;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,true)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  IF public.begin_provider_payout_dispatch(merchant,channel,sender_key,reader_key,approved_payout_id,claim)->>'outcome' <> 'sending'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,approved_payout_id,claim,'pending_approval',approval)->>'state' <> 'pending_approval'
  THEN RAISE EXCEPTION 'Could not persist pending approval'; END IF;
  IF public.get_provider_payout_dispatch(approved_payout_id,admin_user,true)->>'approval_id' IS DISTINCT FROM approval::text
    OR public.get_provider_payout_dispatch(approved_payout_id,provider_user) ? 'approval_id'
  THEN RAISE EXCEPTION 'Pending approval identity is not correctly persisted or isolated'; END IF;

  RESET ROLE;
  UPDATE public.provider_payout_dispatches AS job SET started_at = clock_timestamp() - interval '2 days',
    next_attempt_at = clock_timestamp() WHERE job.payout_id = approved_payout_id;
  SET LOCAL ROLE service_role;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,false)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  IF row_data->>'kind' IS DISTINCT FROM 'approval' THEN RAISE EXCEPTION 'Pending approval was not selected for read-only lookup'; END IF;
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,approved_payout_id,claim,'deferred')->>'state' <> 'review'
  THEN RAISE EXCEPTION 'An aging approval did not become visible for review'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT FROM public.provider_payout_dispatches AS job WHERE job.payout_id = approved_payout_id
      AND job.next_attempt_at > clock_timestamp() + interval '23 hours')
  THEN RAISE EXCEPTION 'An aging approval bypassed the daily reconciliation backoff'; END IF;
  UPDATE public.provider_payout_dispatches AS job SET next_attempt_at = clock_timestamp() WHERE job.payout_id = approved_payout_id;
  SET LOCAL ROLE service_role;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,false)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  proof := jsonb_build_object('merchant_id',merchant,'approval_id',approval,'action','PAYOUT','status','REJECTED',
    'amount',200,'executed_at',NULL,'result',NULL);
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,approved_payout_id,claim,'not_sent',NULL,
    proof - 'executed_at')->>'outcome' <> 'evidence_mismatch'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,approved_payout_id,claim,'not_sent',NULL,
    proof || '{"status":"FAILED"}')->>'outcome' <> 'evidence_mismatch'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,approved_payout_id,claim,'not_sent',NULL,proof)->>'state' <> 'returned'
  THEN RAISE EXCEPTION 'Approval failure or omitted fields could release the principal'; END IF;
  IF NOT EXISTS (SELECT FROM public.service_providers WHERE id = provider_record AND wallet_balance = 2500)
  THEN RAISE EXCEPTION 'Confirmed approval rejection did not restore principal'; END IF;

  rejected_payout_id := (public.request_provider_payout(provider_record,200,'mpesa',phone,'PO-PAYOUTDISPATCH5')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = rejected_payout_id;
  IF public.queue_provider_payout_dispatch(rejected_payout_id,admin_user,version_at,merchant,channel,sender_key,reader_key)->>'outcome' <> 'queued'
  THEN RAISE EXCEPTION 'Could not queue definitive gateway rejection fixture'; END IF;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,true)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  IF public.begin_provider_payout_dispatch(merchant,channel,sender_key,reader_key,rejected_payout_id,claim)->>'outcome' <> 'sending'
  THEN RAISE EXCEPTION 'Could not begin definitive gateway rejection fixture'; END IF;
  proof := jsonb_build_object('source','gateway_rejection','merchant_id',merchant,'channel_id',channel,
    'reference','PW-' || rejected_payout_id::text,'status',403,'code','KYC_NOT_VERIFIED','amount',200);
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,rejected_payout_id,claim,'not_sent',NULL,
    proof || '{"status":401}')->>'outcome' <> 'evidence_mismatch'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,rejected_payout_id,claim,'not_sent',NULL,proof)->>'state' <> 'returned'
    OR public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,rejected_payout_id,claim,'not_sent',NULL,proof)->>'outcome' <> 'duplicate'
  THEN RAISE EXCEPTION 'Unrecognized gateway error could release money or typed response failed to restore the hold'; END IF;

  first_reversal_id := (public.request_provider_payout(provider_record,250,'mpesa',phone,'PO-PAYOUTDISPATCH6')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = first_reversal_id;
  IF public.queue_provider_payout_dispatch(first_reversal_id,admin_user,version_at,merchant,channel,sender_key,reader_key)->>'outcome' <> 'queued'
  THEN RAISE EXCEPTION 'Could not queue reversal-before-success fixture'; END IF;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,true)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  row_data := public.begin_provider_payout_dispatch(merchant,channel,sender_key,reader_key,first_reversal_id,claim);
  started_at := (row_data->>'started_at')::timestamptz;
  transaction := gen_random_uuid();
  proof := jsonb_build_object('merchant_id',merchant,'transaction_id',transaction,'reference','PW-' || first_reversal_id::text,
    'phone',phone,'amount',250,'currency','KES','status','REVERSED','created_at',started_at,
    'occurred_at',started_at,'receipt','QAE7P0Y006','debit_id',gen_random_uuid(),'debit_at',started_at,
    'credit_id',gen_random_uuid(),'credit_at',started_at);
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,first_reversal_id,claim,'returned',NULL,proof)->>'state' <> 'returned'
  THEN RAISE EXCEPTION 'A fully evidenced reversal before the first paid check failed to restore funds'; END IF;
  IF NOT EXISTS (SELECT FROM public.provider_payouts WHERE id = first_reversal_id AND status = 'failed' AND mpesa_receipt_number = 'QAE7P0Y006')
    OR NOT EXISTS (SELECT FROM public.service_providers WHERE id = provider_record AND wallet_balance = 2500)
  THEN RAISE EXCEPTION 'A reversal before the first paid check lost its original receipt or principal'; END IF;

  cancelled_payout_id := (public.request_provider_payout(provider_record,225,'mpesa',phone,'PO-PAYOUTDISPATCH7')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = cancelled_payout_id;
  IF public.queue_provider_payout_dispatch(cancelled_payout_id,admin_user,version_at,merchant,channel,sender_key,reader_key)->>'outcome' <> 'queued'
  THEN RAISE EXCEPTION 'Could not queue manual-review fallback fixture'; END IF;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,true)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = cancelled_payout_id;
  IF public.cancel_provider_payout_dispatch(cancelled_payout_id,admin_user,version_at)->>'outcome' <> 'cancelled'
    OR public.begin_provider_payout_dispatch(merchant,channel,sender_key,reader_key,cancelled_payout_id,claim)->>'outcome' <> 'stale'
  THEN RAISE EXCEPTION 'Cancellation did not fence a previously issued claim'; END IF;
  IF NOT EXISTS (SELECT FROM public.service_providers WHERE id = provider_record AND wallet_balance = 2275)
  THEN RAISE EXCEPTION 'Cancellation returned funds without evidence'; END IF;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = cancelled_payout_id;
  IF public.review_provider_payout(cancelled_payout_id,admin_user,version_at,'record_no_transfer',
    'Confirmed on the merchant statement','QA-AUTO-CANCEL7',225,'5721',true) <> 'record_no_transfer'
  THEN RAISE EXCEPTION 'Cancelled automation prevented a verified manual review'; END IF;

  blocked_payout_id := (public.request_provider_payout(provider_record,200,'mpesa',phone,'PO-PAYOUTDISPATCH3')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = blocked_payout_id;
  IF public.queue_provider_payout_dispatch(blocked_payout_id,admin_user,version_at,merchant,channel,sender_key,reader_key)->>'outcome' <> 'queued'
  THEN RAISE EXCEPTION 'Could not queue preflight fixture payout'; END IF;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,true)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,blocked_payout_id,claim,'review')->>'state' <> 'blocked'
  THEN RAISE EXCEPTION 'Preflight conflict left the payout dispatchable'; END IF;
  IF NOT EXISTS (SELECT FROM public.provider_payouts WHERE id = blocked_payout_id AND status = 'pending' AND review_required)
    OR NOT EXISTS (SELECT FROM public.service_providers WHERE id = provider_record AND wallet_balance = 2300)
  THEN RAISE EXCEPTION 'Preflight conflict released the hold or left the payout dispatchable'; END IF;

  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = blocked_payout_id;
  IF public.review_provider_payout(blocked_payout_id,admin_user,version_at,'record_no_transfer',
    'Confirmed on the merchant statement','QA-AUTO-BLOCK1',200,'5721',true) <> 'record_no_transfer'
  THEN RAISE EXCEPTION 'Manual review could not close an unstarted blocked payout'; END IF;

  receipt_payout_id := (public.request_provider_payout(provider_record,200,'mpesa',phone,'PO-PAYOUTDISPATCH8')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = receipt_payout_id;
  IF public.queue_provider_payout_dispatch(receipt_payout_id,admin_user,version_at,merchant,channel,sender_key,reader_key)->>'outcome' <> 'queued'
  THEN RAISE EXCEPTION 'Could not queue subscriber-number receipt fixture'; END IF;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,true)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  row_data := public.begin_provider_payout_dispatch(merchant,channel,sender_key,reader_key,receipt_payout_id,claim);
  started_at := (row_data->>'started_at')::timestamptz;
  transaction := gen_random_uuid();
  proof := jsonb_build_object('merchant_id',merchant,'transaction_id',transaction,'reference','PW-' || receipt_payout_id::text,
    'phone',phone,'amount',200,'currency','KES','status','SUCCESS','created_at',started_at,
    'occurred_at',started_at,'receipt','A712345678','debit_id',gen_random_uuid(),'debit_at',started_at);
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,receipt_payout_id,claim,'completed',NULL,
    proof)->>'outcome' <> 'evidence_mismatch'
  THEN RAISE EXCEPTION 'A subscriber number could stand in for an M-Pesa receipt'; END IF;
  IF public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,receipt_payout_id,claim,'not_sent',NULL,
    jsonb_build_object('source','gateway_rejection','merchant_id',merchant,'channel_id',channel,
      'reference','PW-' || receipt_payout_id::text,'status',400,'code','INVALID_PHONE','amount',200))->>'state' <> 'returned'
  THEN RAISE EXCEPTION 'The rejected receipt left the dispatch unfinishable'; END IF;
  IF NOT EXISTS (SELECT FROM public.service_providers WHERE id = provider_record AND wallet_balance = 2500)
  THEN RAISE EXCEPTION 'The subscriber-number receipt check moved money'; END IF;

  conflict_payout_id := (public.request_provider_payout(provider_record,300,'mpesa',phone,'PO-PAYOUTDISPATCH4')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT version_at FROM public.provider_payouts WHERE id = conflict_payout_id;
  IF public.queue_provider_payout_dispatch(conflict_payout_id,admin_user,version_at,merchant,channel,sender_key,reader_key)->>'outcome' <> 'queued'
  THEN RAISE EXCEPTION 'Could not queue signed conflict fixture payout'; END IF;
  row_data := public.claim_provider_payout_dispatch(merchant,channel,sender_key,reader_key,true)->'jobs'->0;
  claim := (row_data->>'claim_token')::uuid;
  row_data := public.begin_provider_payout_dispatch(merchant,channel,sender_key,reader_key,conflict_payout_id,claim);
  started_at := (row_data->>'started_at')::timestamptz;
  transaction := gen_random_uuid();
  IF public.record_provider_payout_receipt(conflict_payout_id,merchant,transaction,channel,300,phone,'QAE7P0Y002',started_at,started_at) <> 'recorded'
    OR public.record_provider_payout_receipt(conflict_payout_id,merchant,gen_random_uuid(),channel,300,phone,'QAE7P0Y002',started_at,started_at) <> 'conflict'
  THEN RAISE EXCEPTION 'The first signed receipt was replaced by a conflicting transaction'; END IF;
  proof := jsonb_build_object('merchant_id',merchant,'transaction_id',transaction,'reference','PW-' || conflict_payout_id::text,
    'phone',phone,'amount',300,'currency','KES','status','SUCCESS','created_at',started_at,
    'occurred_at',started_at,'receipt','QAE7P0Y002','debit_id',gen_random_uuid(),'debit_at',started_at);
  BEGIN
    PERFORM public.finish_provider_payout_dispatch(merchant,channel,sender_key,reader_key,conflict_payout_id,claim,'completed',NULL,proof);
    RAISE EXCEPTION 'Conflicting signed receipt allowed monetary settlement';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  IF NOT EXISTS (SELECT FROM public.provider_payouts WHERE id = conflict_payout_id AND status = 'processing' AND mpesa_receipt_number IS NULL)
    OR NOT EXISTS (SELECT FROM public.service_providers WHERE id = provider_record AND wallet_balance = 2200)
  THEN RAISE EXCEPTION 'Contradictory callback changed payout amount or receipt'; END IF;
  RESET ROLE;
  RAISE EXCEPTION 'PROVIDER_PAYOUT_DISPATCH_RESULT pass=31 fail=0';
END;
$$;
