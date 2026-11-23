CREATE TABLE IF NOT EXISTS folder_suggestion_jobs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  response_id text UNIQUE,
  folder_ids uuid[] NOT NULL,
  item_ids uuid[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS folder_suggestion_jobs_user_idx ON folder_suggestion_jobs(user_id);
