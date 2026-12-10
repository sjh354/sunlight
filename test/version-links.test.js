import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyOneVisibleVersionLink} from '../server/db/version-links.js';

test('a matching title is only linked after the external record confirms both identifiers',async()=>{
 const nodes=[{id:'pre-test',title:'Same title'},{id:'pub-test',title:'Same title'}],inserts=[];
 const pool={query:async(sql,args)=>{if(sql.includes('FROM works w JOIN'))return {rows:[{id:'pre-test',work_type:'preprint',kind:'arxiv',value:'1234.56789'},{id:'pub-test',work_type:'conference-paper',kind:'doi',value:'10.1234/example'}]};if(sql.startsWith('SELECT 1 FROM work_version_links'))return {rowCount:0};if(sql.startsWith('INSERT INTO work_version_links'))inserts.push(args);return {rows:[]}}};
 await verifyOneVisibleVersionLink(pool,nodes,{fetcher:async()=>({ok:true,json:async()=>({externalIds:{DOI:'10.1234/example',ArXiv:'1234.56789'}})})});
 assert.deepEqual(inserts[0].slice(0,2),['pre-test','pub-test']);
 const other=[{id:'pre-other',title:'Other title'},{id:'pub-other',title:'Other title'}];
 const mismatched={query:async(sql,args)=>{if(sql.includes('FROM works w JOIN'))return {rows:[{id:'pre-other',work_type:'preprint',kind:'arxiv',value:'1234.56789'},{id:'pub-other',work_type:'conference-paper',kind:'doi',value:'10.1234/example'}]};if(sql.startsWith('SELECT 1 FROM work_version_links'))return {rowCount:0};if(sql.startsWith('INSERT INTO work_version_links'))inserts.push(args);return {rows:[]}}};
 await verifyOneVisibleVersionLink(mismatched,other,{fetcher:async()=>({ok:true,json:async()=>({externalIds:{DOI:'10.1234/example',ArXiv:'9999.99999'}})})});
 assert.equal(inserts.length,1);
});
