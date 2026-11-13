CREATE TABLE IF NOT EXISTS ink_strokes (
  id uuid PRIMARY KEY,
  library_item_id uuid NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
  page integer NOT NULL,
  points jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ink_strokes_item_idx ON ink_strokes(library_item_id);
