// Import a stopped Sunlight SQLite installation into a newly initialized, empty database.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const root = resolve(process.argv[2] || '');
if (!process.argv[2] || !process.env.DATABASE_URL) throw new Error('Usage: DATABASE_URL=... node server/db/import-sqlite.js DATA_ROOT');
const catalog = resolve(root, 'shared/catalog.sqlite');
if (!existsSync(catalog)) throw new Error('Shared catalog is missing');
if (existsSync(resolve(root, 'library.sqlite'))) throw new Error('Unassigned legacy library requires manual review');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const opened = [];
const counts = {};
function open(path) { const db = new DatabaseSync(path, {readOnly:true}); opened.push(db); return db; }
function rows(db, table, order = '') {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) return [];
  return db.prepare(`SELECT * FROM "${table}" ${order}`).all();
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)]));
  return value;
}
async function insert(table, columns, values) {
  const result=await client.query(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${values.map((_, i) => `$${i+1}`).join(',')}) RETURNING *`, values);
  for (let i=0;i<columns.length;i++) {
    const column=columns[i], expected=values[i], actual=result.rows[0][column];
    let same;
    if(actual instanceof Date) {
      const text=String(expected).replace(' ','T');
      const date=/[zZ]|[+-]\d\d(?::?\d\d)?$/.test(text)?text:`${text}Z`;
      same=actual.getTime()===new Date(date).getTime();
    } else if(['keywords','translations','rects'].includes(column)) {
      same=JSON.stringify(canonical(actual))===JSON.stringify(canonical(JSON.parse(expected)));
    } else same=actual===expected;
    if(!same) throw new Error(`Verification failed for ${table}.${column}`);
  }
  counts[table] = (counts[table] || 0) + 1;
}
try {
  await client.connect();
  await client.query('BEGIN');
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  await client.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  await client.query(readFileSync(new URL('./catalog-migration.sql', import.meta.url), 'utf8'));
  const shared = open(catalog);
  for (const r of rows(shared,'works')) await insert('works',['id','title'],[r.id,r.title]);
  for (const r of rows(shared,'identifiers')) await insert('work_identifiers',['kind','value','work_id'],[r.kind,r.value,r.work_id]);
  for (const r of rows(shared,'versions')) {
    if (r.filename !== `${r.hash}.pdf`) throw new Error('Unexpected shared PDF filename; import aborted');
    const pdf = resolve(root,'shared',r.filename);
    if (!existsSync(pdf)) throw new Error('Shared PDF missing; import aborted');
    if (createHash('sha256').update(readFileSync(pdf)).digest('hex') !== r.hash) throw new Error('Shared PDF hash mismatch; import aborted');
    await insert('versions',['id','work_id','pdf_hash','filename','extracted_text','source_text'],[r.id,r.work_id,r.hash,r.filename,r.text,r.source_text || '']);
  }
  for (const r of rows(shared,'summaries')) await insert('shared_summaries',['version_id','mode','short_summary','summary','keywords'],[r.version_id,r.mode,r.short_summary,r.summary,r.keywords || '[]']);
  for (const r of rows(shared,'translations')) await insert('shared_translations',['version_id','page','source_hash','mode','translations'],[r.version_id,r.page,r.source_hash,r.mode,r.translations]);
  const usersRoot = resolve(root,'users');
  const dirs = existsSync(usersRoot) ? readdirSync(usersRoot,{withFileTypes:true}).filter(x=>x.isDirectory()) : [];
  for (const dir of dirs) {
    if (!/^[0-9a-f]{64}$/.test(dir.name)) throw new Error('Unexpected user directory; import aborted');
    const path = resolve(usersRoot,dir.name,'library.sqlite');
    if (!existsSync(path)) throw new Error('User library is missing; import aborted');
    const db = open(path), userId = randomUUID();
    await insert('users',['id','google_sub_hash'],[userId,dir.name]);
    for (const r of rows(db,'papers')) {
      if (!r.shared_version_id) throw new Error('Unlinked paper requires manual review; import aborted');
      await insert('library_items',['id','user_id','version_id','title','arxiv_id','rating','note','created_at','updated_at','last_opened_at','deleted_at'],[r.id,userId,r.shared_version_id,r.title,r.arxiv_id,r.rating,r.note,r.created_at,r.updated_at,r.last_opened_at,r.deleted_at]);
    }
    for (const r of rows(db,'folders')) await insert('folders',['id','user_id','name','created_at'],[r.id,userId,r.name,r.created_at]);
    for (const r of rows(db,'paper_folders')) await insert('paper_folders',['library_item_id','folder_id','user_id'],[r.paper_id,r.folder_id,userId]);
    for (const r of rows(db,'paper_tags')) await insert('paper_tags',['library_item_id','tag'],[r.paper_id,r.tag]);
    for (const r of rows(db,'highlights')) await insert('highlights',['id','library_item_id','page','selected_text','rects','color','created_at'],[r.id,r.paper_id,r.page,r.text,r.rects,r.color,r.created_at]);
    for (const r of rows(db,'annotations')) await insert('annotations',['id','library_item_id','page','selected_text','body','rects','created_at'],[r.id,r.paper_id,r.page,r.text,r.body,r.rects,r.created_at]);
    for (const r of rows(db,'messages','ORDER BY rowid')) await insert('messages',['id','library_item_id','role','content','created_at'],[r.id,r.paper_id,r.role,r.content,r.created_at]);
    for (const r of rows(db,'paper_summaries')) await insert('private_summaries',['library_item_id','mode','short_summary','summary','created_at'],[r.paper_id,r.mode,r.short_summary,r.summary,r.created_at]);
    for (const r of rows(db,'page_translations')) await insert('private_translations',['library_item_id','page','source_hash','mode','translations','created_at'],[r.paper_id,r.page,r.source_hash,r.mode,r.translations,r.created_at]);
    for (const r of rows(db,'ai_responses')) await insert('ai_responses',['library_item_id','cache_key','response','created_at'],[r.paper_id,r.cache_key,r.text,r.created_at]);
  }
  // Applied after the import so imported papers are queued for OpenAlex linking.
  await client.query(readFileSync(new URL('./registry-migration.sql', import.meta.url), 'utf8'));
  await client.query(readFileSync(new URL('./identity-migration.sql', import.meta.url), 'utf8'));
  await client.query(readFileSync(new URL('./metadata-migration.sql', import.meta.url), 'utf8'));
  await client.query(readFileSync(new URL('./web-capture-migration.sql', import.meta.url), 'utf8'));
  await client.query(readFileSync(new URL('./reading-list-migration.sql', import.meta.url), 'utf8'));
  await client.query('COMMIT');
  console.log(JSON.stringify(counts));
} catch (error) {
  await client.query('ROLLBACK').catch(()=>{});
  console.error('Import failed:', error.message);
  process.exitCode = 1;
} finally {
  for (const db of opened) db.close();
  await client.end().catch(()=>{});
}
