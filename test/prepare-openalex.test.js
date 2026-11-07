import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareWork } from '../scripts/prepare-openalex.mjs';

test('OpenAlex arXiv locations are normalized without discarding distinct identifiers', () => {
  const source={id:'https://openalex.org/S4306400194'};
  const result=prepareWork({id:'https://openalex.org/W123',title:'Example',cited_by_count:1000,locations:[
    {source,landing_page_url:'https://arxiv.org/abs/1706.03762v2',pdf_url:'https://arxiv.org/pdf/1706.03762v2.pdf'},
    {source,id:'pmh:oai:arXiv.org:hep-th/9901001'},
    {source:{id:'other'},landing_page_url:'https://arxiv.org/abs/1111.11111'}
  ],referenced_works:['https://openalex.org/W3','https://openalex.org/W3']});
  assert.deepEqual(result.arxiv_ids,['1706.03762','hep-th/9901001']);
  assert.equal(result.identity_ambiguous,true);
  assert.deepEqual(result.references,['https://openalex.org/W3']);
});

test('rejects missing arXiv identifiers and invalid reference identifiers', () => {
  assert.throws(()=>prepareWork({id:'https://openalex.org/W1',cited_by_count:1000,locations:[]}));
  assert.throws(()=>prepareWork({id:'https://openalex.org/W1',cited_by_count:1000,locations:[{source:{id:'https://openalex.org/S4306400194'},landing_page_url:'https://arxiv.org/abs/1706.03762'}],referenced_works:['bad']}));
});
