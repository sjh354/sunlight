-- Shared paper registry: OpenAlex works join uploaded papers in works, with
-- identifiers in work_identifiers and citation edges in citations.
SELECT pg_advisory_xact_lock(hashtextextended('sunlight:catalog',0));
DO $$ BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('sunlight-keyless-catalog')) THEN
    RAISE EXCEPTION 'Stop the catalogue collection before migrating the registry';
  END IF;
END $$;

ALTER TABLE works ADD COLUMN IF NOT EXISTS citation_count integer CHECK (citation_count >= 0);
ALTER TABLE works ADD COLUMN IF NOT EXISTS observed_at timestamptz;
ALTER TABLE work_identifiers DROP CONSTRAINT IF EXISTS work_identifiers_kind_check;
ALTER TABLE work_identifiers ADD CONSTRAINT work_identifiers_kind_check CHECK (kind IN ('doi', 'arxiv', 'openalex'));
CREATE INDEX IF NOT EXISTS work_identifiers_work_idx ON work_identifiers(work_id);
ALTER TABLE versions ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'upload' CHECK (origin IN ('upload', 'arxiv'));
-- A library item holds either a PDF version or, for the reading list, only a work.
ALTER TABLE library_items ADD COLUMN IF NOT EXISTS work_id uuid REFERENCES works(id);
ALTER TABLE library_items ALTER COLUMN version_id DROP NOT NULL;
ALTER TABLE library_items DROP CONSTRAINT IF EXISTS library_items_paper_check;
ALTER TABLE library_items ADD CONSTRAINT library_items_paper_check CHECK ((version_id IS NULL) <> (work_id IS NULL));
CREATE INDEX IF NOT EXISTS library_items_work_idx ON library_items(work_id) WHERE work_id IS NOT NULL;
-- References whose target is not a registry work yet, kept until that work appears.
-- Its foreign key and lookup index are added after the bulk copy below.
CREATE TABLE IF NOT EXISTS pending_references (
  citing_work_id uuid NOT NULL,
  cited_openalex_id text NOT NULL,
  PRIMARY KEY (citing_work_id, cited_openalex_id)
);
CREATE TABLE IF NOT EXISTS identity_candidates (
  openalex_id text PRIMARY KEY,
  payload jsonb NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS work_sources (
  work_id uuid PRIMARY KEY REFERENCES works(id),
  arxiv_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  body text NOT NULL DEFAULT '',
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS enrichment_jobs (
  work_id uuid PRIMARY KEY REFERENCES works(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'not_found', 'no_identifier', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS enrichment_jobs_due_idx ON enrichment_jobs(next_run_at) WHERE status = 'pending';

-- Copy the separate OpenAlex catalogue tables into the registry.
CREATE TABLE registry_migration_seed AS
SELECT DISTINCT ON (openalex_id) openalex_id, title, citation_count, NULL::uuid AS work_id FROM (
  SELECT openalex_id, title, citation_count, 1 AS priority FROM catalog_graph_works
  UNION ALL SELECT openalex_id, title, citation_count, 2 FROM catalog_entries
  UNION ALL SELECT openalex_id, COALESCE(payload->>'title', ''), (payload->>'cited_by_count')::integer, 3 FROM catalog_related_works
    WHERE jsonb_typeof(payload->'cited_by_count') = 'number' AND (payload->>'cited_by_count')::numeric BETWEEN 0 AND 2147483647
) source ORDER BY openalex_id, priority;
ALTER TABLE registry_migration_seed ADD PRIMARY KEY (openalex_id);
UPDATE registry_migration_seed r SET work_id = wi.work_id FROM work_identifiers wi
  WHERE wi.kind = 'openalex' AND wi.value = r.openalex_id;
-- Uploaded papers join the catalogue entry with the same verified arXiv ID or unique DOI.
UPDATE registry_migration_seed r SET work_id = wi.work_id FROM catalog_entries e
  JOIN work_identifiers wi ON wi.kind = 'arxiv' AND wi.value = lower(regexp_replace(e.arxiv_id, 'v\d+$', '', 'i'))
  WHERE r.work_id IS NULL AND e.openalex_id = r.openalex_id;
CREATE TABLE registry_migration_doi AS
SELECT d.doi, (array_agg(d.openalex_id))[1] AS openalex_id FROM (
  SELECT openalex_id, lower(regexp_replace(btrim(payload->>'doi'), '^https?://(dx[.])?doi[.]org/', '', 'i')) AS doi
  FROM catalog_related_works WHERE payload->>'doi' IS NOT NULL
) d JOIN registry_migration_seed r USING (openalex_id)
WHERE d.doi ~ '^10\.\d{4,9}/\S+$' GROUP BY d.doi HAVING count(*) = 1;
UPDATE registry_migration_seed r SET work_id = wi.work_id FROM registry_migration_doi d
  JOIN work_identifiers wi ON wi.kind = 'doi' AND wi.value = d.doi
  WHERE r.work_id IS NULL AND d.openalex_id = r.openalex_id;
UPDATE registry_migration_seed SET work_id = gen_random_uuid() WHERE work_id IS NULL;
ANALYZE registry_migration_seed;

INSERT INTO works(id, title, citation_count, observed_at)
SELECT DISTINCT ON (work_id) work_id, title, citation_count, now() FROM registry_migration_seed ORDER BY work_id, citation_count DESC
ON CONFLICT (id) DO UPDATE SET citation_count = excluded.citation_count, observed_at = excluded.observed_at,
  title = CASE WHEN works.title = '' THEN excluded.title ELSE works.title END;
INSERT INTO work_identifiers(kind, value, work_id)
SELECT 'openalex', openalex_id, work_id FROM registry_migration_seed ON CONFLICT DO NOTHING;
INSERT INTO work_identifiers(kind, value, work_id)
SELECT 'arxiv', lower(regexp_replace(e.arxiv_id, 'v\d+$', '', 'i')), r.work_id FROM catalog_entries e
JOIN registry_migration_seed r USING (openalex_id) ON CONFLICT DO NOTHING;
INSERT INTO work_identifiers(kind, value, work_id)
SELECT 'doi', d.doi, r.work_id FROM registry_migration_doi d JOIN registry_migration_seed r USING (openalex_id) ON CONFLICT DO NOTHING;

CREATE TABLE registry_migration_edges AS
SELECT citing_id, cited_id FROM catalog_graph_references UNION SELECT citing_id, cited_id FROM catalog_references;
ANALYZE registry_migration_edges;
-- The bulk copy runs about twice as fast without per-row foreign key checks.
ALTER TABLE citations DROP CONSTRAINT citations_cited_work_id_fkey, DROP CONSTRAINT citations_citing_work_id_fkey;
DROP INDEX citations_citing_idx;
INSERT INTO citations(cited_work_id, citing_work_id)
SELECT DISTINCT cited.work_id, citing.work_id FROM registry_migration_edges e
JOIN registry_migration_seed citing ON citing.openalex_id = e.citing_id
JOIN registry_migration_seed cited ON cited.openalex_id = e.cited_id
WHERE cited.work_id <> citing.work_id ON CONFLICT DO NOTHING;
INSERT INTO pending_references(citing_work_id, cited_openalex_id)
SELECT DISTINCT citing.work_id, e.cited_id FROM registry_migration_edges e
JOIN registry_migration_seed citing ON citing.openalex_id = e.citing_id
WHERE NOT EXISTS (SELECT 1 FROM registry_migration_seed cited WHERE cited.openalex_id = e.cited_id)
ON CONFLICT DO NOTHING;
ALTER TABLE citations ADD CONSTRAINT citations_cited_work_id_fkey FOREIGN KEY (cited_work_id) REFERENCES works(id),
  ADD CONSTRAINT citations_citing_work_id_fkey FOREIGN KEY (citing_work_id) REFERENCES works(id);
CREATE INDEX citations_citing_idx ON citations(citing_work_id, cited_work_id);
ALTER TABLE pending_references ADD CONSTRAINT pending_references_citing_work_id_fkey FOREIGN KEY (citing_work_id) REFERENCES works(id);
CREATE INDEX pending_references_cited_idx ON pending_references(cited_openalex_id);

INSERT INTO identity_candidates(openalex_id, payload, observed_at)
SELECT openalex_id, payload, observed_at FROM catalog_pending ON CONFLICT DO NOTHING;
INSERT INTO work_sources(work_id, arxiv_id, status, body, observed_at)
SELECT DISTINCT ON (r.work_id) r.work_id, lower(regexp_replace(e.arxiv_id, 'v\d+$', '', 'i')), e.source_status, e.source_text, e.observed_at
FROM catalog_entries e JOIN registry_migration_seed r USING (openalex_id) ORDER BY r.work_id, e.observed_at DESC
ON CONFLICT DO NOTHING;
-- Papers uploaded before the registry still need their OpenAlex link.
INSERT INTO enrichment_jobs(work_id)
SELECT w.id FROM works w WHERE NOT EXISTS (SELECT 1 FROM work_identifiers wi WHERE wi.work_id = w.id AND wi.kind = 'openalex')
ON CONFLICT DO NOTHING;

DROP TABLE registry_migration_edges, registry_migration_doi, registry_migration_seed;
