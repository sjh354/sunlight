-- Web captures own their registry records even when their PDF bytes match another version.
ALTER TABLE versions DROP CONSTRAINT IF EXISTS versions_origin_check;
ALTER TABLE versions ADD CONSTRAINT versions_origin_check CHECK (origin IN ('upload', 'arxiv', 'web'));
ALTER TABLE versions DROP CONSTRAINT IF EXISTS versions_pdf_hash_key;
CREATE UNIQUE INDEX IF NOT EXISTS versions_nonweb_hash_idx ON versions(pdf_hash) WHERE origin <> 'web';
-- Older application versions look up a version solely by PDF hash. Refuse their
-- attempt to attach a web version or merge it into a shared work after rollback.
CREATE OR REPLACE FUNCTION protect_web_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.origin = 'web' AND (NEW.origin <> 'web' OR NEW.work_id <> OLD.work_id) THEN
    RAISE EXCEPTION 'A web capture version cannot become a shared version';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_web_version ON versions;
CREATE TRIGGER protect_web_version BEFORE UPDATE OF origin,work_id ON versions FOR EACH ROW EXECUTE FUNCTION protect_web_version();
CREATE OR REPLACE FUNCTION protect_web_library_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM versions WHERE id=NEW.version_id AND origin='web')
     AND COALESCE(current_setting('sunlight.web_capture_insert',true),'') <> '1' THEN
    RAISE EXCEPTION 'A web capture version must be created through the web capture route';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_web_library_item ON library_items;
CREATE TRIGGER protect_web_library_item BEFORE INSERT OR UPDATE OF version_id,user_id ON library_items FOR EACH ROW EXECUTE FUNCTION protect_web_library_item();
CREATE OR REPLACE FUNCTION protect_web_shared_ai() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM versions WHERE id=NEW.version_id AND origin='web') THEN
    RAISE EXCEPTION 'Web capture results must stay private';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_web_shared_summary ON shared_summaries;
CREATE TRIGGER protect_web_shared_summary BEFORE INSERT OR UPDATE OF version_id ON shared_summaries FOR EACH ROW EXECUTE FUNCTION protect_web_shared_ai();
DROP TRIGGER IF EXISTS protect_web_shared_translation ON shared_translations;
CREATE TRIGGER protect_web_shared_translation BEFORE INSERT OR UPDATE OF version_id ON shared_translations FOR EACH ROW EXECUTE FUNCTION protect_web_shared_ai();
CREATE TABLE IF NOT EXISTS web_captures (
  library_item_id uuid PRIMARY KEY REFERENCES library_items(id) ON DELETE CASCADE,
  url text NOT NULL CHECK (length(url) BETWEEN 1 AND 2000),
  site_name text NOT NULL DEFAULT '' CHECK (length(site_name) <= 255),
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  captured_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS web_captures_lookup_idx ON web_captures(url,content_hash);
-- web-capture-v2: figure, table, equation and code positions collected by the extension.
ALTER TABLE web_captures ADD COLUMN IF NOT EXISTS structure jsonb;
ALTER TABLE private_summaries ADD COLUMN IF NOT EXISTS keywords jsonb NOT NULL DEFAULT '[]'::jsonb;
