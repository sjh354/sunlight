import { randomUUID } from 'node:crypto';
import { referenceDois } from './citation-doi.js';

// The caller owns the transaction; serialize each DOI before creating its work.
export async function saveCitations(client, citingWorkId, text) {
  for (const doi of referenceDois(text).sort()) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sunlight:doi:${doi}`]);
    let result = await client.query("SELECT work_id FROM work_identifiers WHERE kind='doi' AND value=$1", [doi]);
    let citedWorkId = result.rows[0]?.work_id;
    if (!citedWorkId) {
      citedWorkId = randomUUID();
      await client.query('INSERT INTO works(id,title) VALUES($1,$2)', [citedWorkId,'']);
      await client.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('doi',$1,$2)", [doi,citedWorkId]);
    }
    if (citedWorkId !== citingWorkId) {
      await client.query('INSERT INTO citations(cited_work_id,citing_work_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [citedWorkId,citingWorkId]);
    }
  }
}
