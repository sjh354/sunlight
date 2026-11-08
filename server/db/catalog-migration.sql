-- Additive catalogue: OpenAlex IDs are kept separate from DOI/arXiv identities.
CREATE TABLE IF NOT EXISTS catalog_entries (
  openalex_id text PRIMARY KEY,
  arxiv_id text NOT NULL UNIQUE,
  title text NOT NULL,
  citation_count integer NOT NULL CHECK (citation_count >= 0),
  source_text text NOT NULL DEFAULT '',
  source_status text NOT NULL DEFAULT 'pending',
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS catalog_references (
  citing_id text NOT NULL REFERENCES catalog_entries(openalex_id),
  cited_id text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (citing_id, cited_id)
);
CREATE INDEX IF NOT EXISTS catalog_references_cited_idx ON catalog_references(cited_id);
CREATE TABLE IF NOT EXISTS catalog_pending (
  openalex_id text PRIMARY KEY,
  payload jsonb NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS catalog_related_works (
  openalex_id text PRIMARY KEY,
  payload jsonb NOT NULL,
  common_citations integer NOT NULL CHECK (common_citations >= 5),
  observed_at timestamptz NOT NULL DEFAULT now()
);
-- OpenAlex graph is independent of verified links to the user's library.
CREATE TABLE IF NOT EXISTS catalog_graph_works (
  openalex_id text PRIMARY KEY,
  title text NOT NULL,
  citation_count integer NOT NULL CHECK (citation_count >= 0),
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS catalog_graph_references (
  citing_id text NOT NULL REFERENCES catalog_graph_works(openalex_id),
  cited_id text NOT NULL,
  PRIMARY KEY (citing_id, cited_id)
);
CREATE INDEX IF NOT EXISTS catalog_graph_references_cited_idx ON catalog_graph_references(cited_id);
