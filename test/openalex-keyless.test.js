import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {collectOpenAlex,exportOpenAlex} from '../scripts/collect-openalex-keyless.mjs';

function mockFetch(data,calls){
  return async url=>{
    calls.push(String(url));
    const params=url.searchParams;
    if(params.has('group_by'))return Response.json({meta:{count:data.length},group_by:[...new Set(data.map(x=>x.publication_year))].map(year=>({key:String(year),count:data.filter(x=>x.publication_year===year).length}))});
    const year=Number(params.get('filter').match(/publication_year:(\d+)/)[1]);
    const works=data.filter(x=>x.publication_year===year);const per=Number(params.get('per_page')),page=Number(params.get('page'));
    return Response.json({meta:{count:works.length},results:works.slice((page-1)*per,page*per)});
  };
}
const work=(i,year)=>({id:`https://openalex.org/W${i}`,publication_year:year,cited_by_count:500,title:'A',locations:[],referenced_works:[]});

test('keyless collection partitions by year, resumes, and exports each record once',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openalex-'));try{
    const data=[...Array.from({length:101},(_,i)=>work(i+1,2020)),work(102,2021)],calls=[];
    const options={directory:dir,fetcher:mockFetch(data,calls),pause:async()=>{}};
    assert.deepEqual(await collectOpenAlex(options),{collected:102,total:102,complete:true});
    assert.equal(calls.length,7);calls.length=0;
    assert.deepEqual(await collectOpenAlex(options),{collected:102,total:102,complete:true});assert.equal(calls.length,4);
    const output=join(dir,'export.jsonl');assert.equal(await exportOpenAlex(dir,output),102);
    assert.equal((await readFile(output,'utf8')).trim().split('\n').length,102);
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('stops when counts change or a year exceeds the paging limit',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openalex-'));try{
    const first=[work(1,2020)],options={directory:dir,fetcher:mockFetch(first,[]),pause:async()=>{}};
    await collectOpenAlex(options);
    await assert.rejects(collectOpenAlex({...options,fetcher:mockFetch([...first,work(2,2020)],[])}),/changed/);
    await assert.rejects(collectOpenAlex({...options,directory:join(dir,'large'),fetcher:async()=>Response.json({meta:{count:10001},group_by:[{key:'2020',count:10001}]})}),/partition/);
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('reconciliation rejects a changed page even when the total count is unchanged',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openalex-'));try{
    let pages=0;
    const fetcher=async url=>{
      if(url.searchParams.has('group_by'))return Response.json({meta:{count:1},group_by:[{key:'2020',count:1}]});
      return Response.json({meta:{count:1},results:[work(++pages===1?1:2,2020)]});
    };
    await assert.rejects(collectOpenAlex({directory:dir,fetcher,pause:async()=>{}}),/changed during collection/);
  }finally{await rm(dir,{recursive:true,force:true})}
});
