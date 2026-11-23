import {readFileSync} from 'node:fs';

// Base schema followed by every migration, in deployment order.
export async function applySchema(db) {
  for(const file of ['schema.sql','catalog-migration.sql','registry-migration.sql','identity-migration.sql','metadata-migration.sql','web-capture-migration.sql','ink-migration.sql','ink-style-migration.sql','reading-list-migration.sql','user-settings-migration.sql','folder-tree-migration.sql','folder-suggestion-migration.sql','folder-background-migration.sql','saved-link-migration.sql'])await db.query(readFileSync(new URL(`./${file}`,import.meta.url),'utf8'));
}
