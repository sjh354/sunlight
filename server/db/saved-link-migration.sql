-- 링크 모음(planning/link-collection.md): 사용자가 나중에 볼 웹 페이지 주소. 다시 실행해도 안전하다.
CREATE TABLE IF NOT EXISTS saved_links (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url text NOT NULL CHECK (length(url) BETWEEN 1 AND 2000),
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 500),
  site_name text NOT NULL DEFAULT '' CHECK (length(site_name) <= 255),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, url)
);
CREATE INDEX IF NOT EXISTS saved_links_user_idx ON saved_links(user_id, created_at DESC);
