UPDATE shared_summaries SET keywords='[]'::jsonb WHERE jsonb_typeof(keywords) <> 'array';
UPDATE private_summaries SET keywords='[]'::jsonb WHERE jsonb_typeof(keywords) <> 'array';
UPDATE shared_summaries s SET keywords=(
  SELECT COALESCE(jsonb_agg(jsonb_build_object('term', CASE WHEN jsonb_typeof(k)='string' THEN k #>> '{}' ELSE COALESCE(k ->> 'term', '') END,
    'anchor', COALESCE(k ->> 'anchor', ''), 'section', COALESCE(k ->> 'section', '')) ORDER BY n), '[]'::jsonb)
  FROM jsonb_array_elements(s.keywords) WITH ORDINALITY AS e(k, n) WHERE jsonb_typeof(k) IN ('string', 'object'))
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(s.keywords) k WHERE jsonb_typeof(k) <> 'object' OR NOT (k ? 'term' AND k ? 'anchor' AND k ? 'section'));
UPDATE private_summaries s SET keywords=(
  SELECT COALESCE(jsonb_agg(jsonb_build_object('term', CASE WHEN jsonb_typeof(k)='string' THEN k #>> '{}' ELSE COALESCE(k ->> 'term', '') END,
    'anchor', COALESCE(k ->> 'anchor', ''), 'section', COALESCE(k ->> 'section', '')) ORDER BY n), '[]'::jsonb)
  FROM jsonb_array_elements(s.keywords) WITH ORDINALITY AS e(k, n) WHERE jsonb_typeof(k) IN ('string', 'object'))
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(s.keywords) k WHERE jsonb_typeof(k) <> 'object' OR NOT (k ? 'term' AND k ? 'anchor' AND k ? 'section'));
