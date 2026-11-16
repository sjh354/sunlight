-- 사용자 페이지: 프로필, AI 이용 방식(요금제·사용자 API 키), 크레딧, 무료 사용량.
-- 운영자가 이메일로 크레딧을 지급할 때만 쓰는 소문자 이메일의 SHA-256. 이메일 원문은 저장하지 않는다.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_hash text CHECK (email_hash ~ '^[0-9a-f]{64}$');
-- 허용 목록에서 빠진 계정을 90일 뒤 지울 때 기준으로 쓰는 마지막 로그인 시각.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
CREATE INDEX IF NOT EXISTS users_email_hash_idx ON users(email_hash);
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 50),
  -- 나이 대신 출생 연도를 받아 해가 바뀌어도 값이 맞게 한다. 미래 연도는 서버에서 거부한다.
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
  -- AES-256-GCM(iv 12바이트 + 태그 16바이트 + 암호문). 브라우저에는 끝 4자리(hint)만 보낸다.
  openai_key_encrypted bytea,
  openai_key_hint text,
  -- 1 크레딧 = 모델 API 비용 $0.001. 마지막 요청 뒤 0 아래로 내려갈 수 있다.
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
-- 요금제를 끄고 키도 없는 사용자의 하루(한국 시간) 사용 비용(크레딧).
CREATE TABLE IF NOT EXISTS ai_daily_usage (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  credits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
-- AI 사용 기록. 모든 이용 방식(운영자·요금제·무료·사용자 키)의 모델 호출을 한 건씩 남긴다. 사용자 키는 비용(credits)을 비운다.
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
-- 계정에 저장하는 마지막 화면 선택(정렬·패널 폭 등). 서버가 허용한 키만 저장한다.
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  prefs jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- 논문마다 마지막으로 읽은 쪽.
ALTER TABLE library_items ADD COLUMN IF NOT EXISTS last_page integer CHECK (last_page BETWEEN 1 AND 10000);
-- 로그인 세션. 서버를 다시 시작해도 유지한다. 쿠키 값 대신 그 해시를 키로 저장한다.
CREATE TABLE IF NOT EXISTS sessions (
  id_hash text PRIMARY KEY CHECK (id_hash ~ '^[0-9a-f]{64}$'),
  user_sub_hash text NOT NULL CHECK (user_sub_hash ~ '^[0-9a-f]{64}$'),
  profile jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_sub_hash);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
