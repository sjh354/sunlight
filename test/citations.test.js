import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractReferences,findCitations} from '../shared/citations.js';

test('citation lookup uses numbered bibliography entries, not body citations',()=>{
 const paper='Body text\n[1] this is not a bibliography entry.\n\nReferences\n[1] Ada Author. First paper.\nContinued details.\n[2] Ben Writer. Second paper.\n';
 const refs=extractReferences(paper);assert.equal(refs.length,2);assert.equal(refs[0].text,'[1] Ada Author. First paper. Continued details.');
 assert.equal(findCitations(paper,'see [2]'),'[2] Ben Writer. Second paper.');
 assert.match(findCitations(paper,'[1, 2]'),/First paper[\s\S]*Second paper/);
 assert.equal(findCitations('No references heading\n[1] text','[1]'),'');
 assert.equal(findCitations(paper,'figure 2'),'');
});
