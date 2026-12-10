ALTER TABLE folder_suggestions ADD COLUMN IF NOT EXISTS status text;
UPDATE folder_suggestions SET status=CASE WHEN dismissed THEN 'dismissed' WHEN folder_id IS NULL THEN 'none' ELSE 'pending' END WHERE status IS NULL;
ALTER TABLE folder_suggestions ALTER COLUMN status SET DEFAULT 'pending';
ALTER TABLE folder_suggestions ALTER COLUMN status SET NOT NULL;
CREATE OR REPLACE FUNCTION folder_suggestion_status_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.dismissed AND (TG_OP = 'INSERT' OR NOT OLD.dismissed) THEN NEW.status := 'dismissed';
  ELSIF TG_OP = 'UPDATE' AND OLD.dismissed AND NOT NEW.dismissed AND NEW.status = 'dismissed' THEN NEW.status := 'pending';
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
