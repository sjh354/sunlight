-- Identity checks for uploads saved without a verified DOI or arXiv ID.
CREATE TABLE IF NOT EXISTS identity_jobs (
  work_id uuid PRIMARY KEY REFERENCES works(id),
  -- PDF document title already matched against the first page; the only text sent to a title search.
  title text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'not_found', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS identity_jobs_due_idx ON identity_jobs(next_run_at) WHERE status = 'pending';
-- Uploads saved before this queue get one check of the arXiv ID printed in their text.
INSERT INTO identity_jobs(work_id)
SELECT DISTINCT v.work_id FROM versions v WHERE v.origin <> 'web' AND NOT EXISTS (SELECT 1 FROM work_identifiers wi WHERE wi.work_id = v.work_id)
ON CONFLICT DO NOTHING;
