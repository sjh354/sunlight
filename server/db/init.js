import {readFileSync} from 'node:fs';
import pg from 'pg';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
try {await db.connect();await db.query('BEGIN');await db.query(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));await db.query(readFileSync(new URL('./catalog-migration.sql',import.meta.url),'utf8'));await db.query('COMMIT');console.log('Sunlight schema initialized');}
catch(error){await db.query('ROLLBACK').catch(()=>{});console.error('Initialization failed:',error.code||error.message);process.exitCode=1;}
finally {await db.end().catch(()=>{});}
