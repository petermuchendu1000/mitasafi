DO $test$
DECLARE
  subject_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  closed_id uuid := gen_random_uuid();
  payload jsonb;
  d date := '2025-06-10';
  checks int := 0;
BEGIN
  IF has_function_privilege('anon', 'public.account_data_export_sections(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.build_account_data_export(uuid,text[],date,date)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.account_export_profile(uuid,timestamptz,timestamptz)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.build_account_data_export(uuid,text[],date,date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Export ownership boundary is not installed';
  END IF;
  checks := checks + 1;

  INSERT INTO auth.users (id,email) VALUES
    (subject_id, 'account-export-owner@test.invalid'), (other_id, 'account-export-other@test.invalid'), (closed_id, 'account-export-closed@test.invalid');
  INSERT INTO public.profiles (id,email,full_name,metadata) VALUES
    (subject_id, 'account-export-owner@test.invalid', 'Export owner', '{"secret_private_value":true}'),
    (other_id, 'account-export-other@test.invalid', 'Other user', '{}'),
    (closed_id, 'erased-' || replace(closed_id::text, '-', '') || '@erased.invalid', 'Erased account', '{"erased_at":"2025-01-01T00:00:00Z"}');
  INSERT INTO public.user_preferences (user_id,email_notifications,preferred_language)
    VALUES (subject_id,false,'en') ON CONFLICT (user_id) DO UPDATE SET email_notifications = false;
  INSERT INTO public.notifications (user_id,user_role,type,title,message,created_at) VALUES
    (subject_id,'tenant','account_update','Private title','Private message','2025-06-09T21:00:00Z'),
    (subject_id,'tenant','account_update','Before start','Before start body','2025-06-09T20:59:59Z'),
    (subject_id,'tenant','account_update','After end','After end body','2025-06-10T21:00:00Z'),
    (other_id,'tenant','account_update','Other account content','Other account body','2025-06-09T21:01:00Z');

  SET LOCAL ROLE service_role;
  IF public.account_data_export_sections(subject_id) IS DISTINCT FROM ARRAY['account','customer']
    OR public.account_data_export_sections(closed_id) IS NOT NULL
    OR public.build_account_data_export(closed_id,ARRAY['account'],d,d) IS NOT NULL THEN
    RAISE EXCEPTION 'Section availability does not distinguish active and erased profiles';
  END IF;
  checks := checks + 1;

  payload := public.build_account_data_export(subject_id,ARRAY['account'],d,d);
  IF payload->>'format_version' IS DISTINCT FROM '1' OR payload->'activity_dates'->>'time_zone' IS DISTINCT FROM 'Africa/Nairobi'
    OR payload->'sections'->'account'->'profile'->>'account_id' IS DISTINCT FROM subject_id::text
    OR payload->'sections'->'account'->'preferences'->>'email_notifications' IS DISTINCT FROM 'false'
    OR payload->'sections' ? 'customer' THEN RAISE EXCEPTION 'Export did not honor selection and ownership'; END IF;
  checks := checks + 1;

  IF jsonb_array_length(payload->'sections'->'account'->'notifications') IS DISTINCT FROM 1
    OR (payload->'sections'->'account'->'notifications'->0->>'received_at')::timestamptz IS DISTINCT FROM '2025-06-09T21:00:00Z'::timestamptz
    OR payload::text ~ 'secret_private_value|Private title|Private message|Other user|Other account' THEN
    RAISE EXCEPTION 'Export leaked private fields or missed the Nairobi date bounds';
  END IF;
  checks := checks + 1;

  payload := public.build_account_data_export(subject_id,ARRAY['customer']);
  IF payload->'sections'->'customer' IS NULL OR payload->'sections' ? 'account'
    OR payload->'activity_dates'->'from' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'All-time customer download included unrelated account fields';
  END IF;
  checks := checks + 1;

  BEGIN
    PERFORM public.build_account_data_export(subject_id,ARRAY['account','account'],d,d);
    RAISE EXCEPTION 'Duplicate sections were accepted';
  EXCEPTION WHEN invalid_parameter_value THEN checks := checks + 1;
  END;
  BEGIN
    PERFORM public.build_account_data_export(subject_id,ARRAY['account'],d + 1,d);
    RAISE EXCEPTION 'Swapped dates were accepted';
  EXCEPTION WHEN invalid_parameter_value THEN checks := checks + 1;
  END;
  BEGIN
    PERFORM public.build_account_data_export(subject_id,ARRAY['provider']);
    RAISE EXCEPTION 'An unavailable section was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN checks := checks + 1;
  END;

  RESET ROLE;
  RAISE EXCEPTION 'ACCOUNT_DATA_EXPORT_RESULT pass=% fail=0', checks;
END;
$test$;
