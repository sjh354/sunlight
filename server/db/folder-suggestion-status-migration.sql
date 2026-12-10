ALTER TABLE folder_suggestions ADD COLUMN IF NOT EXISTS status text;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'folder_suggestions' AND column_name = 'dismissed') THEN
    EXECUTE $q$UPDATE folder_suggestions SET status=CASE WHEN dismissed THEN 'dismissed' WHEN folder_id IS NULL THEN 'none' ELSE 'pending' END WHERE status IS NULL$q$;
  END IF;
END $$;
ALTER TABLE folder_suggestions ALTER COLUMN status SET DEFAULT 'pending';
ALTER TABLE folder_suggestions ALTER COLUMN status SET NOT NULL;
CREATE OR REPLACE FUNCTION folder_suggestion_status_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW)->>'dismissed')::boolean AND (TG_OP = 'INSERT' OR NOT (to_jsonb(OLD)->>'dismissed')::boolean) THEN NEW.status := 'dismissed';
  ELSIF TG_OP = 'UPDATE' AND (to_jsonb(OLD)->>'dismissed')::boolean AND NOT (to_jsonb(NEW)->>'dismissed')::boolean AND NEW.status = 'dismissed' THEN NEW.status := 'pending';
  END IF;
  IF NEW.status = 'pending' AND NEW.folder_id IS NULL THEN NEW.status := 'none';
  ELSIF NEW.status = 'none' AND NEW.folder_id IS NOT NULL THEN NEW.status := 'pending';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS folder_suggestions_status_sync ON folder_suggestions;
CREATE TRIGGER folder_suggestions_status_sync BEFORE INSERT OR UPDATE ON folder_suggestions
  FOR EACH ROW EXECUTE FUNCTION folder_suggestion_status_sync();
ALTER TABLE folder_suggestions DROP CONSTRAINT IF EXISTS folder_suggestions_status_check;
ALTER TABLE folder_suggestions ADD CONSTRAINT folder_suggestions_status_check
  CHECK (status IN ('pending', 'none', 'dismissed') AND (status <> 'pending' OR folder_id IS NOT NULL));
