import {openalexUrl} from '../server/openalex.js';
import {mkdir,readFile,writeFile,rename,unlink,link,open} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const filter='locations.source.id:S4306400194,cited_by_count:>499';
const fields='id,title,doi,cited_by_count,locations,referenced_works,publication_year';

async function request(params,fetcher){
  const url=new URL('https://api.openalex.org/works');
  for(const [key,value] of Object.entries(params))url.searchParams.set(key,String(value));
  const response=await fetcher(openalexUrl(url),{signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error(`OpenAlex HTTP ${response.status}; Retry-After: ${response.headers.get('retry-after')||'not supplied'}`);
  const data=await response.json();
  if(!data.meta||!Number.isInteger(data.meta.count))throw Error('Invalid OpenAlex response');
  return data;
}

async function saveNew(path,value){
  const temp=path+'.'+randomUUID()+'.tmp';
  try{await writeFile(temp,JSON.stringify(value),{mode:0o600,flag:'wx'});await rename(temp,path)}
  catch(error){await unlink(temp).catch(()=>{});throw error}
}

export async function collectOpenAlex({directory,fetcher=fetch,pause=delay,maxWorks=null}={}){
  if(!directory||maxWorks!==null&&(!Number.isSafeInteger(maxWorks)||maxWorks<1))throw Error('Invalid collection arguments');
  await mkdir(directory,{recursive:true,mode:0o700});
  const groups=await request({filter,group_by:'publication_year',per_page:100},fetcher);
  const years=groups.group_by;
  if(!Array.isArray(years)||years.some(g=>!/^\d{4}$/.test(String(g.key))||!Number.isSafeInteger(g.count)||g.count<0||g.count>10000))throw Error('Unsupported publication-year partition');
  if(new Set(years.map(g=>String(g.key))).size!==years.length||years.reduce((sum,g)=>sum+g.count,0)!==groups.meta.count)throw Error('Publication-year groups do not cover the result set');
  const pageSize=maxWorks===null?100:Math.min(100,maxWorks);
  const plan={version:1,filter,fields,maxWorks,pageSize,total:groups.meta.count,years:years.map(g=>({year:String(g.key),count:g.count})).sort((a,b)=>a.year.localeCompare(b.year))};
  const planPath=join(directory,'plan.json');
  try{const saved=JSON.parse(await readFile(planPath,'utf8'));if(JSON.stringify(saved)!==JSON.stringify(plan))throw Error('OpenAlex results changed; start a new collection directory')}
  catch(error){if(error.code==='ENOENT')await saveNew(planPath,plan);else throw error}
  let collected=0;const ids=new Set();
  for(const group of plan.years){
    for(let page=1;page<=Math.ceil(group.count/pageSize);page++){
      if(maxWorks!==null&&collected>=maxWorks)return {collected,total:plan.total,complete:false};
      const path=join(directory,`${group.year}-${String(page).padStart(3,'0')}.json`);
      let result;
      try{result=JSON.parse(await readFile(path,'utf8'))}
      catch(error){
        if(error.code!=='ENOENT')throw error;
        result=await request({filter:`${filter},publication_year:${group.year}`,sort:'openalex_id:asc',per_page:pageSize,page,select:fields},fetcher);
        if(result.meta.count!==group.count)throw Error(`OpenAlex year ${group.year} changed; start a new collection directory`);
        const expected=Math.min(pageSize,group.count-(page-1)*pageSize);
        if(!Array.isArray(result.results)||result.results.length!==expected)throw Error(`Incomplete OpenAlex page ${group.year}/${page}`);
        await saveNew(path,result);
        await pause(250);
      }
      if(result.meta?.count!==group.count||!Array.isArray(result.results)||result.results.length!==Math.min(pageSize,group.count-(page-1)*pageSize))throw Error('Invalid saved OpenAlex page');
      for(const work of result.results){
        if(!/^https:\/\/openalex\.org\/W\d+$/.test(work.id||'')||String(work.publication_year)!==group.year||!Number.isInteger(work.cited_by_count)||work.cited_by_count<500||ids.has(work.id))throw Error('Invalid or duplicate OpenAlex work');
        ids.add(work.id);collected++;
      }
    }
    console.log(`OpenAlex year ${group.year}: ${group.count} works checked`);
  }
  if(collected!==plan.total)throw Error('OpenAlex total does not match collected records');
  for(const group of plan.years)for(let page=1;page<=Math.ceil(group.count/pageSize);page++){
    const saved=JSON.parse(await readFile(join(directory,`${group.year}-${String(page).padStart(3,'0')}.json`),'utf8'));
    const current=await request({filter:`${filter},publication_year:${group.year}`,sort:'openalex_id:asc',per_page:pageSize,page,select:'id'},fetcher);
    if(current.meta.count!==group.count||!Array.isArray(current.results)||current.results.length!==saved.results.length||current.results.some((work,i)=>work.id!==saved.results[i].id))throw Error('OpenAlex results changed during collection; start a new collection directory');
    await pause(250);
  }
  console.log('OpenAlex year partitions reconciled');
  return {collected,total:plan.total,complete:true};
}

export async function exportOpenAlex(directory,output){
  const plan=JSON.parse(await readFile(join(directory,'plan.json'),'utf8'));
  if(plan.maxWorks!==null)throw Error('Cannot export a pilot collection as complete');
  const temp=output+'.'+randomUUID()+'.tmp',file=await open(temp,'wx',0o600);let count=0;const ids=new Set();
  try{
    for(const group of plan.years)for(let page=1;page<=Math.ceil(group.count/plan.pageSize);page++){
      const saved=JSON.parse(await readFile(join(directory,`${group.year}-${String(page).padStart(3,'0')}.json`),'utf8'));
      if(!Array.isArray(saved.results)||saved.results.length!==Math.min(plan.pageSize,group.count-(page-1)*plan.pageSize))throw Error('Cannot export an incomplete collection');
      for(const work of saved.results){
        if(!validExportWork(work,group.year)||ids.has(work.id))throw Error('Invalid or duplicate exported work');
        ids.add(work.id);count++;await file.writeFile(JSON.stringify(work)+'\n');
      }
    }
    if(count!==plan.total)throw Error('Cannot export an incomplete collection');
    await file.close();await link(temp,output);await unlink(temp);return count;
  }catch(error){await file.close().catch(()=>{});await unlink(temp).catch(()=>{});throw error}
}
function validExportWork(work,year){return /^https:\/\/openalex\.org\/W\d+$/.test(work.id||'')&&String(work.publication_year)===year&&Number.isInteger(work.cited_by_count)&&work.cited_by_count>=500}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [directory,output]=process.argv.slice(2);
  if(!directory||!output)throw Error('Usage: node scripts/collect-openalex-keyless.mjs DIRECTORY OUTPUT.jsonl');
  const result=await collectOpenAlex({directory});
  if(result.complete)console.log(`Collected and exported ${await exportOpenAlex(directory,output)} works`);
}
