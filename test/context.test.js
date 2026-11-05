import {test} from 'node:test';
import assert from 'node:assert/strict';
import {relevantContext,summaryContext} from '../server/context.js';

test('local retrieval chooses matching passages within a bounded context',()=>{
 const paper='Overview '.repeat(300)+'\n'+'irrelevant '.repeat(1200)+'\nSpecific method uses zirconium catalysts for hydrogen production. '+'conclusion '.repeat(200);
 const result=relevantContext(paper,'How are zirconium catalysts used?',6500);
 assert.ok(result.length<=6500);assert.match(result,/zirconium catalysts/);assert.match(result,/Overview/);
});
test('summary sampling omits a LaTeX preamble and large bibliography',()=>{
 const paper='preamble '.repeat(500)+'\\begin{document}'+'intro '.repeat(2500)+' end marker '+ '\\bibliography{refs}'+'references '.repeat(3000);
 const result=summaryContext(paper,3000);assert.ok(result.length<=3003);assert.doesNotMatch(result,/preamble|bibliography/);assert.match(result,/end marker/);
});
