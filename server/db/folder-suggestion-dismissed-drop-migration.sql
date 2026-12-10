CREATE OR REPLACE FUNCTION folder_suggestion_status_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'pending' AND NEW.folder_id IS NULL THEN NEW.status := 'none'; END IF;
  RETURN NEW;
END $$;
ALTER TABLE folder_suggestions DROP COLUMN IF EXISTS dismissed;
