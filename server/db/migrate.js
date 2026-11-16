import '../env.js';
import {readFileSync} from 'node:fs';
import pg from 'pg';

const files=process.argv.slice(2);
if(!files.length||files.some(name=>!/^[a-z-]+-migration\.sql$/.test(name)))throw Error('Usage: node server/db/migrate.js <migration.sql> [...]');
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
try{await db.connect();await db.query('BEGIN');for(const file of files)await db.query(readFileSync(new URL(`./${file}`,import.meta.url),'utf8'));await db.query('COMMIT');console.log('Migration completed');}
catch(error){await db.query('ROLLBACK').catch(()=>{});console.error('Migration failed:',error.code||error.name);process.exitCode=1;}
finally{await db.end().catch(()=>{});}
