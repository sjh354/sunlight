import 'dotenv/config';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import pg from 'pg';
import {ingestVerified} from '../../scripts/run-catalog-keyless.mjs';

if (!process.env.DATABASE_URL || process.argv.length !== 3) throw Error('Usage: DATABASE_URL=... node server/db/load-catalog.js verified.jsonl');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
const input=createInterface({input:createReadStream(process.argv[2]),crlfDelay:Infinity});
let saved=0,total=0;
try {
  for await (const line of input) {
    if (!line.trim()) continue;
    saved+=await ingestVerified(pool,[JSON.parse(line)]);total++;
  }
  console.log(`Saved ${saved}; pending identity review ${total-saved}`);
} finally {input.close();await pool.end();}
