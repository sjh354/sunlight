import 'dotenv/config';
import {readFileSync} from 'node:fs';
import pg from 'pg';
if(!process.env.DATABASE_URL) throw Error('DATABASE_URL is required');
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
try {
  await db.connect();await db.query('BEGIN');
  await db.query(readFileSync(new URL('./catalog-migration.sql',import.meta.url),'utf8'));
  await db.query(readFileSync(new URL('./registry-migration.sql',import.meta.url),'utf8'));
  await db.query('COMMIT');console.log('Catalogue migration completed');
} catch(error) {await db.query('ROLLBACK').catch(()=>{});console.error('Catalogue migration failed:',error.code||error.name);process.exitCode=1;}
finally {await db.end().catch(()=>{});}
