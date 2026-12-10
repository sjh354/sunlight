ALTER TABLE users ADD COLUMN IF NOT EXISTS email_hash text CHECK (email_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
CREATE INDEX IF NOT EXISTS users_email_hash_idx ON users(email_hash);
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 50),
  birth_year smallint CHECK (birth_year BETWEEN 1900 AND 2100),
  bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 1000),
  current_work text NOT NULL DEFAULT '' CHECK (char_length(current_work) <= 500),
  interests jsonb NOT NULL DEFAULT '[]'::jsonb,
  system_prompt text NOT NULL DEFAULT '' CHECK (char_length(system_prompt) <= 2000),
  research_field text NOT NULL DEFAULT '' CHECK (char_length(research_field) <= 100),
  career_stage text CHECK (career_stage IN ('undergraduate', 'masters', 'phd', 'postdoc', 'researcher', 'professor', 'industry', 'other')),
  answer_level text CHECK (answer_level IN ('basic', 'major', 'expert')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS user_ai_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan_enabled boolean NOT NULL DEFAULT false,
  openai_key_encrypted bytea,
  openai_key_hint text,
  credit_balance bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS credit_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('grant', 'usage', 'adjust')),
  feature text,
  input_tokens integer,
  cached_input_tokens integer,
  output_tokens integer,
  balance_after bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_ledger_user_idx ON credit_ledger(user_id, created_at);
CREATE TABLE IF NOT EXISTS ai_daily_usage (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  credits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS ai_usage_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('admin', 'plan', 'free', 'byok')),
  feature text NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0,
  cached_input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  credits integer,
  balance_after bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_usage_log_user_idx ON ai_usage_log(user_id, created_at);
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  prefs jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE library_items ADD COLUMN IF NOT EXISTS last_page integer CHECK (last_page BETWEEN 1 AND 10000);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash text PRIMARY KEY CHECK (id_hash ~ '^[0-9a-f]{64}$'),
  user_sub_hash text NOT NULL CHECK (user_sub_hash ~ '^[0-9a-f]{64}$'),
  profile jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_sub_hash);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
