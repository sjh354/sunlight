import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

const arxivId = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i;
const openalexId = /^https:\/\/openalex\.org\/W\d+$/;

export function prepareWork(work) {
  if (!openalexId.test(work.id || '') || !Number.isInteger(work.cited_by_count)) throw Error('Invalid OpenAlex work');
  const ids = new Set();
  for (const location of work.locations || []) {
    if (location.source?.id !== 'https://openalex.org/S4306400194') continue;
    for (const value of [location.id, location.landing_page_url, location.pdf_url, location.doi]) {
      const match = String(value || '').match(/(?:arxiv\.org\/(?:abs|pdf)\/|arxiv\.org:|10\.48550\/arxiv\.)([^?#\s]+)/i);
      const id = match?.[1].replace(/\.pdf$/i, '').replace(/v\d+$/i, '').toLowerCase();
      if (id && arxivId.test(id)) ids.add(id);
    }
  }
  if (!ids.size) throw Error(`No arXiv ID for ${work.id}`);
  const references = work.referenced_works || [];
  if (!Array.isArray(references) || references.some(id => !openalexId.test(id))) throw Error(`Invalid references for ${work.id}`);
  return { openalex_id: work.id, arxiv_ids: [...ids].sort(), identity_ambiguous: ids.size > 1, doi: work.doi || null, title: work.title || '', citation_count: work.cited_by_count, references: [...new Set(references)] };
}

async function main() {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw Error('Usage: node scripts/prepare-openalex.mjs input.jsonl output.jsonl');
  const stream = createWriteStream(output, { flags: 'wx', mode: 0o600 });
  const lines = createInterface({ input: createReadStream(input), crlfDelay: Infinity });
  let count = 0;
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const record = prepareWork(JSON.parse(line));
      if (!stream.write(JSON.stringify(record) + '\n')) await once(stream, 'drain');
      count++;
    }
    stream.end();
    await once(stream, 'finish');
    console.log(`Prepared ${count} works`);
  } catch (error) { stream.destroy(); throw error; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
