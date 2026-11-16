-- 폴더 트리: 폴더 안에 폴더를 두고(parent_id), 논문은 폴더 하나에만 넣는다. 다시 실행해도 안전하다.
ALTER TABLE folders ADD COLUMN IF NOT EXISTS parent_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='folders_parent_fk') THEN
    -- 상위 폴더를 지우면 하위 폴더도 지워진다. 논문 연결(paper_folders)도 함께 지워져 논문은 폴더 밖 라이브러리에 남는다.
    ALTER TABLE folders ADD CONSTRAINT folders_parent_fk FOREIGN KEY (parent_id, user_id) REFERENCES folders(id, user_id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS folders_parent_idx ON folders(parent_id);
-- 같은 이름은 같은 상위 폴더 안에서만 막는다(대소문자 무시).
DROP INDEX IF EXISTS folders_user_name_idx;
CREATE UNIQUE INDEX IF NOT EXISTS folders_sibling_name_idx ON folders(user_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
-- 이미 여러 폴더에 들어 있는 논문이 있으면 여기서 실패하고 이관 전체가 되돌려진다.
CREATE UNIQUE INDEX IF NOT EXISTS paper_folders_one_folder_idx ON paper_folders(library_item_id);
