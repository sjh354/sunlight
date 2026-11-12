import {createReadStream,createWriteStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {arxivMetadata} from '../server/metadata.js';
import {openalexUrl} from '../server/openalex.js';
import {prepareWork} from './prepare-openalex.mjs';

const [input,output]=process.argv.slice(2);
if(!input||!output)throw Error('Usage: node scripts/collect-arxiv.mjs ids.txt output.jsonl');
const lines=createInterface({input:createReadStream(input),crlfDelay:Infinity});
const out=createWriteStream(output,{flags:'wx',mode:0o600});
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
let processed=0,failed=0;
for await(const line of lines){
  const id=line.trim().replace(/^https?:\/\/arxiv\.org\/(abs|pdf)\//i,'').replace(/\.pdf$/i,'').replace(/v\d+$/i,'').toLowerCase();
  if(!id||id.startsWith('#'))continue;
  try {
    if(!/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})$/i.test(id))throw Error('Invalid arXiv ID');
    const metadata=await arxivMetadata(id);if(!metadata?.title)throw Error('arXiv metadata unavailable');
    const response=await fetch(openalexUrl(`https://api.openalex.org/works/https://doi.org/${encodeURIComponent('10.48550/arxiv.'+id)}`),{signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error(`OpenAlex HTTP ${response.status}`);
    const row=prepareWork(await response.json());
    if(!row.arxiv_ids.includes(id)||norm(metadata.title)!==norm(row.title))throw Error('Identity does not match');
    if(!out.write(JSON.stringify({...row,verified_arxiv_id:id,identity_status:'verified_title'})+'\n'))await once(out,'drain');
    processed++;
  }catch(error){failed++;console.error(id,error.message)}
  await new Promise(resolve=>setTimeout(resolve,3000));
}
out.end();await once(out,'finish');
console.log(`Prepared ${processed}; failed ${failed}`);
if(failed)process.exitCode=1;
