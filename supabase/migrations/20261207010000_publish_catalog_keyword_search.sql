-- Make the catalog's names and local keywords searchable in the published view.
CREATE OR REPLACE VIEW public.service_catalog_public WITH (security_invoker = true) AS
SELECT service.*, category.name AS category_name, category.slug AS category_slug, category.icon AS category_icon,
  subcategory.name AS subcategory_name, subcategory.slug AS subcategory_slug,
  category.slug || '/' || COALESCE(subcategory.slug, '') || '/' || service.slug AS full_path,
  setweight(to_tsvector('english', service.name), 'A') ||
    setweight(to_tsvector('english', COALESCE(array_to_string(service.keywords, ' '), '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(service.description, '')), 'B') ||
    setweight(to_tsvector('english', category.name), 'C') ||
    setweight(to_tsvector('english', COALESCE(subcategory.name, '')), 'C') AS search_vector
FROM public.services AS service
JOIN public.service_categories AS category ON category.id = service.category_id
LEFT JOIN public.service_subcategories AS subcategory ON subcategory.id = service.subcategory_id
WHERE service.is_active IS TRUE AND category.is_active IS TRUE
  AND (service.subcategory_id IS NULL OR (subcategory.category_id = service.category_id AND subcategory.is_active IS TRUE));

CREATE OR REPLACE FUNCTION public.search_published_service_catalog(
  p_query text,
  p_limit integer DEFAULT 5
)
RETURNS TABLE (
  id uuid,
  name text,
  category_id uuid,
  category_name text,
  category_slug text,
  subcategory_id uuid,
  subcategory_name text,
  subcategory_slug text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH search AS (
    SELECT left(lower(regexp_replace(btrim(COALESCE(p_query, '')), '[[:space:]]+', ' ', 'g')), 200) AS term
  ), prefixed AS (
    SELECT search.term,
      to_tsquery('english', COALESCE((
        SELECT string_agg(quote_literal(word) || ':*', ' & ')
        FROM regexp_split_to_table(search.term, '[^[:alnum:]]+') AS word
        WHERE length(word) >= 2
      ), '')) AS query
    FROM search
    WHERE length(search.term) >= 2
  )
  SELECT service.id, service.name, service.category_id, service.category_name, service.category_slug,
    service.subcategory_id, service.subcategory_name, service.subcategory_slug
  FROM public.service_catalog_public AS service
  CROSS JOIN prefixed
  CROSS JOIN LATERAL (
    SELECT COALESCE(bool_or(lower(keyword) = prefixed.term), false) AS exact_alias,
      COALESCE(bool_or(strpos(lower(keyword), prefixed.term) = 1), false) AS prefix_alias
    FROM unnest(service.keywords) AS keyword
  ) AS match
  WHERE strpos(lower(service.name), prefixed.term) > 0
    OR match.prefix_alias OR service.search_vector @@ prefixed.query
  ORDER BY CASE
    WHEN lower(service.name) = prefixed.term THEN 0
    WHEN match.exact_alias THEN 1
    WHEN strpos(lower(service.name), prefixed.term) = 1 THEN 2
    WHEN match.prefix_alias THEN 3
    WHEN strpos(lower(service.name), prefixed.term) > 0 THEN 4
    ELSE 5
  END,
  ts_rank(service.search_vector, prefixed.query) DESC, service.name, service.id
  LIMIT greatest(1, least(COALESCE(p_limit, 5), 80))
$$;

REVOKE ALL ON FUNCTION public.search_published_service_catalog(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_published_service_catalog(text, integer) TO anon, authenticated, service_role;
