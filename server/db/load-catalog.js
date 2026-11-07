import 'dotenv/config';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import pg from 'pg';

if (!process.env.DATABASE_URL || process.argv.length !== 3) throw Error('Usage: DATABASE_URL=... node server/db/load-catalog.js verified.jsonl');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
const input=createInterface({input:createReadStream(process.argv[2]),crlfDelay:Infinity});
let saved=0,skipped=0;
try {
  for await (const line of input) {
    if (!line.trim()) continue;
    const row=JSON.parse(line);
    if (!['verified_title','verified_doi'].includes(row.identity_status) || !row.verified_arxiv_id) {
      if(!/^https:\/\/openalex\.org\/W\d+$/.test(row.openalex_id))throw Error('Invalid pending identifier');
      await pool.query('INSERT INTO catalog_pending(openalex_id,payload) VALUES($1,$2) ON CONFLICT(openalex_id) DO UPDATE SET payload=excluded.payload,observed_at=now()',[row.openalex_id,JSON.stringify(row)]);
      skipped++;continue;
    }
    if (!/^https:\/\/openalex\.org\/W\d+$/.test(row.openalex_id) || !/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})$/i.test(row.verified_arxiv_id) || typeof row.title!=='string' || !Number.isInteger(row.citation_count) || row.citation_count<0 || !Array.isArray(row.references) || row.references.some(id=>!/^https:\/\/openalex\.org\/W\d+$/.test(id))) throw Error('Invalid catalogue record');
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`INSERT INTO catalog_entries(openalex_id,arxiv_id,title,citation_count) VALUES($1,$2,$3,$4)
        ON CONFLICT(openalex_id) DO UPDATE SET title=excluded.title,citation_count=excluded.citation_count,observed_at=now()
        WHERE catalog_entries.arxiv_id=excluded.arxiv_id`,[row.openalex_id,row.verified_arxiv_id,row.title,row.citation_count]);
      const check=await client.query('SELECT arxiv_id FROM catalog_entries WHERE openalex_id=$1',[row.openalex_id]);
      if(check.rows[0]?.arxiv_id!==row.verified_arxiv_id) throw Error('Existing arXiv identity differs');
      await client.query('INSERT INTO catalog_references(citing_id,cited_id) SELECT $1, x FROM unnest($2::text[]) x ON CONFLICT DO NOTHING',[row.openalex_id,row.references]);
      await client.query('DELETE FROM catalog_pending WHERE openalex_id=$1',[row.openalex_id]);
      await client.query('COMMIT');saved++;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  console.log(`Saved ${saved}; pending identity review ${skipped}`);
} finally {input.close();await pool.end();}
