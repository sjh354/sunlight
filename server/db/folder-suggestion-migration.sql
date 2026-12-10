CREATE TABLE IF NOT EXISTS folder_suggestions (
  library_item_id uuid PRIMARY KEY REFERENCES library_items(id) ON DELETE CASCADE,
  folder_id uuid REFERENCES folders(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '',
  dismissed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
