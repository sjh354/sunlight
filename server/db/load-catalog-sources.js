import 'dotenv/config';
import pg from 'pg';
import {setTimeout as delay} from 'node:timers/promises';
import {latexSource} from '../metadata.js';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
try {
  const rows=(await pool.query("SELECT openalex_id,arxiv_id FROM catalog_entries WHERE source_status='pending' ORDER BY openalex_id")).rows;
  let done=0,errors=0,failed=0;
  for(const row of rows){
    try {
      const source=await latexSource(row.arxiv_id,{bulk:true});
      await pool.query("UPDATE catalog_entries SET source_text=$2,source_status=$3 WHERE openalex_id=$1 AND source_status='pending'",[row.openalex_id,source,source?'available':'unavailable']);
      done++;errors=0;
      if(done%50===0)console.log(`Processed ${done}/${rows.length}`);
    }catch(error){failed++;console.error('Source fetch failed:',row.arxiv_id,error.name);if(++errors>=5)throw Error('Too many consecutive fetch failures');}
    await delay(3000);
  }
  console.log(`Processed ${done}/${rows.length}`);
  if(failed)process.exitCode=1;
}finally{await pool.end();}
