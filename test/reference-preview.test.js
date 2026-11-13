import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveReference} from '../server/db/reference-preview.js';

const empty={query:async()=>({rows:[]})};
const json=body=>new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
function fetcher(routes){const calls=[];const fn=async url=>{const href=String(url);calls.push(href);for(const [match,reply] of routes)if(href.includes(match))return reply(href);return new Response('',{status:404})};fn.calls=calls;return fn}
const work=(id,title,cited,year,authors=['Jia Deng','Wei Dong'])=>({id:`https://openalex.org/${id}`,title,doi:`https://doi.org/10.1000/${id.toLowerCase()}`,publication_year:year,cited_by_count:cited,
  authorships:authors.map(name=>({author:{display_name:name}})),abstract_inverted_index:{Image:[0],data:[1]},primary_location:null});

test('arXiv references use the arXiv abstract and abs URL',async()=>{
  const xml='<feed><entry><id>http://arxiv.org/abs/2309.10668v2</id><title>Language Modeling Is Compression</title><summary> It has long been established. </summary><author><name>Grégoire Delétang</name></author><author><name>Anian Ruoss</name></author></entry></feed>';
  const fetch=fetcher([['export.arxiv.org',()=>new Response(xml)]]);
  const r=await resolveReference({arxiv:'2309.10668',title:'Language modeling is compression'},{pool:empty,fetcher:fetch});
  assert.deepEqual(r,{found:true,source:'arxiv',title:'Language Modeling Is Compression',authors:['Grégoire Delétang','Anian Ruoss'],authorCount:2,abstract:'It has long been established.',year:null,url:'https://arxiv.org/abs/2309.10668'});
  // 같은 질의는 다시 묻지 않는다.
  await resolveReference({arxiv:'2309.10668',title:'Language modeling is compression'},{pool:empty,fetcher:fetch});assert.equal(fetch.calls.length,1);
});

test('library metadata with an abstract answers without outside requests',async()=>{
  const pool={query:async(sql,args)=>({rows:args[0]==='doi'?[{title:'Stored title',authors:[{name:'A Author'}],author_count:3,abstract:'Stored abstract',publication_year:2020}]:[]})};
  const fetch=fetcher([]);
  const r=await resolveReference({doi:'10.1000/stored',title:'Stored title'},{pool,fetcher:fetch});
  assert.equal(fetch.calls.length,0);assert.equal(r.source,'library');assert.equal(r.abstract,'Stored abstract');assert.equal(r.url,'https://doi.org/10.1000/stored');assert.equal(r.authorCount,3);
});

test('title search needs the same title and a printed author, and prefers the printed year then citations',async()=>{
  const title='ImageNet: A large-scale hierarchical image database';
  const fetch=fetcher([['title.search',()=>json({results:[work('W2','ImageNet: A Large-Scale Hierarchical Image Database',3168,2009),work('W1','ImageNet: A large-scale hierarchical image database',68729,2009),work('W3','ImageNet: A large-scale hierarchical image database',90000,2010),work('W4','ImageNet: A large-scale hierarchical image database',99999,2009,['Someone Else'])]})]]);
  const r=await resolveReference({title,year:'2009',text:'Jia Deng, Wei Dong, and Li Fei-Fei. '+title},{pool:empty,fetcher:fetch});
  assert.equal(r.url,'https://doi.org/10.1000/w1');assert.equal(r.abstract,'Image data');
  const other=fetcher([['title.search',()=>json({results:[work('W5','A different paper entirely here',10,2009)]})]]);
  assert.deepEqual(await resolveReference({title:'Some unknown reference title',text:'Jia Deng. Some unknown reference title.'},{pool:empty,fetcher:other}),{found:false});
});

test('web captures never ask outside services',async()=>{
  const fetch=fetcher([]);
  assert.deepEqual(await resolveReference({arxiv:'2401.00001',title:'Private page link target'},{pool:empty,fetcher:fetch,external:false}),{found:false});
  assert.equal(fetch.calls.length,0);
});
