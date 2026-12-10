import {readFileSync} from 'node:fs';

const MIGRATIONS_IN_DEPLOY_ORDER=['schema.sql','catalog-migration.sql','registry-migration.sql','identity-migration.sql','metadata-migration.sql','web-capture-migration.sql','ink-migration.sql','ink-style-migration.sql','reading-list-migration.sql','user-settings-migration.sql','folder-tree-migration.sql','folder-suggestion-migration.sql','folder-background-migration.sql','saved-link-migration.sql','folder-suggestion-status-migration.sql','summary-keyword-migration.sql','folder-suggestion-dismissed-drop-migration.sql'];

export async function applySchema(db) {
  for(const file of MIGRATIONS_IN_DEPLOY_ORDER)await db.query(readFileSync(new URL(`./${file}`,import.meta.url),'utf8'));
}
