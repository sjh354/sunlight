import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceDois} from '../server/db/citation-doi.js';

test('finds unambiguous DOI references without treating the paper DOI as a citation',()=>{
  const text='Title DOI 10.1234/self\nReferences\n[1] A. First. doi:10.1234/ABC.\n[2] B. Second (https://doi.org/10.5678/def).\n[3] ambiguous 10.1234/one and 10.1234/two';
  assert.deepEqual(referenceDois(text),['10.1234/abc','10.5678/def']);
  assert.deepEqual(referenceDois('10.1234/self'),[]);
});
