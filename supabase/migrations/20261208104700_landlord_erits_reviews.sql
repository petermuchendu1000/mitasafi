-- A reviewed worksheet preserves exactly one closed receipt month and property.
-- It is local evidence for a taxpayer's reconciliation and filing preparation.
CREATE TABLE IF NOT EXISTS public.landlord_erits_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  month date NOT NULL CHECK (isfinite(month) AND extract(day FROM month) = 1),
  property_key text NOT NULL CHECK (property_key COLLATE "C" ~ '^(building|unit):[0-9a-f-]{36}$'),
  version integer NOT NULL CHECK (version > 0),
  digest text NOT NULL CHECK (digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
  report jsonb NOT NULL CHECK (jsonb_typeof(report) = 'object'),
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (landlord_id,month,property_key,version),
  UNIQUE (landlord_id,month,property_key,digest)
);
ALTER TABLE public.landlord_erits_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.landlord_erits_reviews FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_landlord_erits_review()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'A reviewed rental-income worksheet is immutable.' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS guard_landlord_erits_review ON public.landlord_erits_reviews;
CREATE TRIGGER guard_landlord_erits_review BEFORE UPDATE OR DELETE ON public.landlord_erits_reviews
  FOR EACH ROW EXECUTE FUNCTION public.guard_landlord_erits_review();

CREATE OR REPLACE FUNCTION public.landlord_erits_review_report(p_actor_id uuid,p_month date,p_scope text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  current_month constant date := date_trunc('month',statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  data jsonb;
BEGIN
  IF p_scope IS NULL OR NOT public.landlord_rent_settlement_month_valid(p_month)
    OR NOT EXISTS (SELECT 1 FROM public.landlord_erits_properties(p_actor_id) AS property
      WHERE property.property_key = p_scope) THEN RETURN NULL; END IF;
  IF p_month = current_month THEN RETURN jsonb_build_object('open',true); END IF;
  data := public.export_landlord_erits_collections(p_actor_id,p_month,p_scope);
  IF data IS NULL OR data ? 'too_large' THEN RETURN data; END IF;
  -- Unrelated property labels must not invalidate a review of this property.
  RETURN jsonb_set(data,'{properties}',coalesce((SELECT jsonb_agg(item)
    FROM jsonb_array_elements(data->'properties') AS item WHERE item->>'key' = p_scope),'[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.landlord_erits_review_digest(p_report jsonb)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = ''
AS $$
  SELECT encode(sha256(convert_to(p_report::text,'UTF8')),'hex');
$$;

CREATE OR REPLACE FUNCTION public.get_landlord_erits_review(p_actor_id uuid,p_month date,p_scope text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  data jsonb;
  versions jsonb;
  revision text;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  data := public.landlord_erits_review_report(p_actor_id,p_month,p_scope);
  IF data IS NULL THEN RETURN NULL; END IF;
  IF data ? 'open' THEN RETURN jsonb_build_object('state','open'); END IF;
  IF NOT (data ? 'too_large') THEN revision := public.landlord_erits_review_digest(data); END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id',review.id,'version',review.version,
    'reviewed_at',review.reviewed_at,'received',review.report->'totals'->'received',
    'flagged',review.report->'totals'->'flagged','excluded',review.report->'totals'->'excluded',
    'unresolved',review.report->'totals'->'unresolved',
    'count',review.report->'count','current',coalesce(review.digest = revision,false))
    ORDER BY review.version DESC),'[]'::jsonb) INTO versions
  FROM (SELECT saved.* FROM public.landlord_erits_reviews AS saved
    WHERE saved.landlord_id = p_actor_id AND saved.month = p_month AND saved.property_key = p_scope
    ORDER BY saved.version DESC LIMIT 20) AS review;

  IF data ? 'too_large' THEN RETURN jsonb_build_object('state','too_large','versions',versions); END IF;
  RETURN jsonb_build_object('state','ready','revision',revision,'received',data->'totals'->'received',
    'count',data->'count','flagged',data->'totals'->'flagged','excluded',data->'totals'->'excluded',
    'unresolved',data->'totals'->'unresolved','versions',versions);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_landlord_erits_review(p_actor_id uuid,p_month date,p_scope text,p_revision text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  data jsonb;
  saved_id uuid;
  next_version integer;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF p_revision IS NULL OR p_revision COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_scope IS NULL
    OR NOT public.landlord_rent_settlement_month_valid(p_month) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor_id::text || ':' || to_char(p_month,'YYYY-MM') || ':' || p_scope,262121047));
  data := public.landlord_erits_review_report(p_actor_id,p_month,p_scope);
  IF data IS NULL OR data ? 'open' OR data ? 'too_large' THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  SELECT review.id INTO saved_id FROM public.landlord_erits_reviews AS review
  WHERE review.landlord_id = p_actor_id AND review.month = p_month AND review.property_key = p_scope
    AND review.digest = p_revision;
  IF FOUND THEN RETURN jsonb_build_object('outcome','saved','id',saved_id); END IF;
  IF public.landlord_erits_review_digest(data) IS DISTINCT FROM p_revision THEN
    RETURN jsonb_build_object('outcome','changed');
  END IF;

  SELECT coalesce(max(review.version),0) + 1 INTO next_version FROM public.landlord_erits_reviews AS review
  WHERE review.landlord_id = p_actor_id AND review.month = p_month AND review.property_key = p_scope;
  INSERT INTO public.landlord_erits_reviews (landlord_id,month,property_key,version,digest,report)
  VALUES (p_actor_id,p_month,p_scope,next_version,p_revision,data) RETURNING id INTO saved_id;
  RETURN jsonb_build_object('outcome','saved','id',saved_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.export_landlord_erits_review(p_actor_id uuid,p_review_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  saved public.landlord_erits_reviews%ROWTYPE;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  SELECT * INTO saved FROM public.landlord_erits_reviews AS review
  WHERE review.id = p_review_id AND review.landlord_id = p_actor_id;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.landlord_erits_properties(p_actor_id) AS property
    WHERE property.property_key = saved.property_key) THEN RETURN NULL; END IF;
  RETURN saved.report;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_landlord_erits_review(),public.landlord_erits_review_report(uuid,date,text),
  public.landlord_erits_review_digest(jsonb),public.get_landlord_erits_review(uuid,date,text),
  public.save_landlord_erits_review(uuid,date,text,text),public.export_landlord_erits_review(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_landlord_erits_review(uuid,date,text),public.save_landlord_erits_review(uuid,date,text,text),
  public.export_landlord_erits_review(uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
