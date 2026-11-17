-- 폴더 자동 제안(planning/auto-organize.md): 서재 항목마다 제안 기록 하나. 다시 실행해도 안전하다.
CREATE TABLE IF NOT EXISTS folder_suggestions (
  library_item_id uuid PRIMARY KEY REFERENCES library_items(id) ON DELETE CASCADE,
  -- 비어 있으면 "맞는 폴더 없음". 제안된 폴더를 지워도 비워서 같은 뜻으로 다룬다.
  folder_id uuid REFERENCES folders(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '',
  dismissed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
