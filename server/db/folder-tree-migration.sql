ALTER TABLE folders ADD COLUMN IF NOT EXISTS parent_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='folders_parent_fk') THEN
    ALTER TABLE folders ADD CONSTRAINT folders_parent_fk FOREIGN KEY (parent_id, user_id) REFERENCES folders(id, user_id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS folders_parent_idx ON folders(parent_id);
DROP INDEX IF EXISTS folders_user_name_idx;
CREATE UNIQUE INDEX IF NOT EXISTS folders_sibling_name_idx ON folders(user_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS paper_folders_one_folder_idx ON paper_folders(library_item_id);
