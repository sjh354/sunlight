DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='library_items' AND column_name='in_reading_list') THEN
    ALTER TABLE library_items ADD COLUMN in_reading_list boolean NOT NULL DEFAULT false;
    UPDATE library_items SET in_reading_list=true WHERE version_id IS NULL;
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS figure_explanations (
  library_item_id uuid NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
  figure_key text NOT NULL,
  response text NOT NULL,
  PRIMARY KEY (library_item_id, figure_key)
);
CREATE TABLE IF NOT EXISTS work_version_links (
  preprint_work_id uuid PRIMARY KEY REFERENCES works(id) ON DELETE CASCADE,
  published_work_id uuid NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  evidence text NOT NULL,
  CHECK (preprint_work_id <> published_work_id)
);
-- The Semantic Scholar record for BERT explicitly lists both identifiers.
INSERT INTO work_version_links(preprint_work_id,published_work_id,evidence)
SELECT pre.work_id,pub.work_id,'Semantic Scholar DOI:10.18653/v1/n19-1423'
FROM work_identifiers pre JOIN work_identifiers pub ON pub.kind='doi' AND pub.value='10.18653/v1/n19-1423'
WHERE pre.kind='arxiv' AND pre.value='1810.04805' AND pre.work_id<>pub.work_id
ON CONFLICT(preprint_work_id) DO NOTHING;
