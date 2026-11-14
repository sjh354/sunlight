import 'dotenv/config';
import {readFileSync} from 'node:fs';
import pg from 'pg';
import {headerTitle} from '../metadata.js';
import {enqueueIdentity} from './catalog.js';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
try{await db.connect();await db.query('BEGIN');await db.query(readFileSync(new URL('./reading-list-migration.sql',import.meta.url),'utf8'));const rows=(await db.query("SELECT DISTINCT ON (v.work_id) v.work_id,i.title,v.extracted_text FROM library_items i JOIN versions v ON v.id=i.version_id JOIN enrichment_jobs e ON e.work_id=v.work_id AND e.status='no_identifier' LEFT JOIN identity_jobs j ON j.work_id=v.work_id WHERE j.work_id IS NULL ORDER BY v.work_id,i.created_at")).rows;for(const row of rows){const title=headerTitle(row.title,row.extracted_text);if(title)await enqueueIdentity(db,row.work_id,title)}await db.query('COMMIT');console.log('Reading list migration completed');}
catch(error){await db.query('ROLLBACK').catch(()=>{});console.error('Reading list migration failed:',error.code||error.name);process.exitCode=1;}
finally{await db.end().catch(()=>{});}
