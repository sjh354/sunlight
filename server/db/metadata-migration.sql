-- OpenAlex metadata for shared works, kept apart from identity data.
CREATE TABLE IF NOT EXISTS work_metadata (
  work_id uuid PRIMARY KEY REFERENCES works(id),
  -- 'missing' means OpenAlex returned nothing for the ID; it is checked again at the next refresh.
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'missing')),
  publication_year integer,
  publication_date date,
  work_type text,
  language text,
  venue text,
  authors jsonb NOT NULL DEFAULT '[]',
  author_count integer NOT NULL DEFAULT 0,
  topic jsonb,
  keywords jsonb NOT NULL DEFAULT '[]',
  abstract text NOT NULL DEFAULT '',
  counts_by_year jsonb NOT NULL DEFAULT '[]',
  fwci double precision,
  citation_percentile double precision,
  oa_url text,
  is_retracted boolean NOT NULL DEFAULT false,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  next_refresh_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS work_metadata_refresh_idx ON work_metadata(next_refresh_at);
-- Daily OpenAlex request counts for the metadata worker (UTC days, matching the OpenAlex budget reset).
CREATE TABLE IF NOT EXISTS metadata_usage (
  day date PRIMARY KEY,
  requests integer NOT NULL DEFAULT 0,
  works integer NOT NULL DEFAULT 0,
  paused_until timestamptz,
  last_run_at timestamptz
);
