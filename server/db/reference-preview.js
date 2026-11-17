import {getLibraryItem} from './paper-routes.js';
import {abstractText} from './work-metadata.js';
import {openalexUrl} from '../openalex.js';
import {arxivMetadata,normalizeTitle} from '../metadata.js';

// 인용 미리보기에 보일 참고 문헌의 제목·저자·초록·원문 주소.
// 서재 공용 목록(work_identifiers·work_metadata)을 먼저 보고, 없으면 arXiv ID는 arXiv, DOI와 제목은 OpenAlex에 묻는다.
// 제목 검색은 정규화한 제목이 같고 저자 성 하나가 참고 문헌 글에 있을 때만 받아들인다. OpenAlex에 같은 논문이 중복 등록된 경우가 있어
// 그중 참고 문헌의 연도와 같은 것, 다음으로 피인용이 많은 것을 고른다.
// 웹 캡처는 개인 페이지일 수 있어 외부에 묻지 않는다. fetcher를 넘기지 않으면 arXiv는 arxivFetch로 간격을 지킨다.
const ARXIV=/^\d{4}\.\d{4,5}$/,DOI=/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i;
const FIELDS='id,title,doi,publication_year,cited_by_count,authorships,abstract_inverted_index,primary_location';
const cache=new Map(),DAY=24*60*60*1000;
const words=value=>new Set(String(value||'').normalize('NFKD').toLowerCase().match(/[a-z]+/g)||[]);
const clip=(value,max)=>String(value||'').replace(/\s+/g,' ').trim().slice(0,max);

function fromOpenAlex(work){
  const authorships=Array.isArray(work.authorships)?work.authorships:[];
  const doi=String(work.doi||'').replace(/^https:\/\/doi\.org\//i,'');
  const landing=work.primary_location?.landing_page_url;
  return {found:true,source:'openalex',title:clip(work.title,500),authors:authorships.slice(0,30).map(a=>clip(a.author?.display_name,200)).filter(Boolean),authorCount:authorships.length,
    abstract:abstractText(work.abstract_inverted_index),year:Number.isSafeInteger(work.publication_year)?work.publication_year:null,
    url:DOI.test(doi)?`https://doi.org/${doi}`:/^https?:\/\//.test(landing||'')?landing:String(work.id||'')};
}

async function openalex(fetcher,path){
  const response=await fetcher(openalexUrl(`https://api.openalex.org/${path}`),{signal:AbortSignal.timeout(10000),redirect:'error'});
  if(response.status===404)return null;
  if(!response.ok)throw Error(`OpenAlex HTTP ${response.status}`);
  return response.json();
}

async function fromLibrary(pool,kind,value){
  const row=(await pool.query(`SELECT w.title,m.authors,m.author_count,m.abstract,m.publication_year FROM work_identifiers i JOIN works w ON w.id=i.work_id
    LEFT JOIN work_metadata m ON m.work_id=w.id AND m.status='ok' WHERE i.kind=$1 AND i.value=$2`,[kind,value])).rows[0];
  if(!row?.title)return null;
  const authors=(Array.isArray(row.authors)?row.authors:[]).map(a=>clip(a?.name,200)).filter(Boolean);
  return {found:true,source:'library',title:clip(row.title,500),authors,authorCount:Math.max(authors.length,row.author_count||0),abstract:row.abstract||'',year:row.publication_year??null,
    url:kind==='arxiv'?`https://arxiv.org/abs/${value}`:`https://doi.org/${value}`};
}

export async function resolveReference({arxiv,doi,title,text,year},{pool,fetcher,external=true}){
  arxiv=ARXIV.test(arxiv||'')?arxiv:'';doi=DOI.test(doi||'')?doi.toLowerCase():'';title=clip(title,500);text=clip(text,2000);
  const key=JSON.stringify([arxiv,doi,normalizeTitle(title),external]),hit=cache.get(key);
  if(hit&&hit.until>Date.now())return hit.value;
  let local=null;
  if(arxiv)local=await fromLibrary(pool,'arxiv',arxiv);
  if(!local&&doi)local=await fromLibrary(pool,'doi',doi);
  // 서재 정보에 초록까지 있으면 외부에 묻지 않는다. 외부 조회가 실패해도 서재 정보가 있으면 그것을 보인다.
  let value=(local?.abstract||!external)?local:null;
  if(!value&&external)try{
    if(arxiv){const meta=await arxivMetadata(arxiv,{fetcher});if(meta?.title)value={found:true,source:'arxiv',title:clip(meta.title,500),authors:meta.authors||[],authorCount:meta.authors?.length||0,abstract:meta.abstract||'',year:null,url:`https://arxiv.org/abs/${arxiv}`}}
    if(!value&&doi){const work=await openalex(fetcher||fetch,`works/doi:${encodeURIComponent(doi)}?select=${FIELDS}`);if(work?.title)value=fromOpenAlex(work)}
    if(!value&&!local&&normalizeTitle(title).length>=15){
      const query=title.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu,' ').trim(),wanted=normalizeTitle(title),printed=words(text);
      const results=(await openalex(fetcher||fetch,`works?filter=title.search:${encodeURIComponent(query)}&select=${FIELDS}&per-page=10`))?.results||[];
      const matches=results.filter(work=>normalizeTitle(work.title)===wanted&&(work.authorships||[]).some(a=>{const surname=[...words(a.author?.display_name)].at(-1);return surname?.length>=2&&printed.has(surname)}));
      const printedYear=Number(year)||null,rank=work=>[work.publication_year===printedYear?1:0,work.cited_by_count||0];
      matches.sort((a,b)=>{const x=rank(a),y=rank(b);return y[0]-x[0]||y[1]-x[1]});
      if(matches.length)value=fromOpenAlex(matches[0]);
    }
  }catch(error){if(!local)throw error}
  value||=local||{found:false};
  if(cache.size>=1000)cache.delete(cache.keys().next().value);
  cache.set(key,{value,until:Date.now()+DAY});
  return value;
}

export function referencePreviewRoutes(app,pool){
  app.post('/api/papers/:id/reference-preview',async(req,res)=>{
    const paper=await getLibraryItem(pool,req.userId,req.params.id);if(!paper)return res.sendStatus(404);
    const {arxiv,doi,title,text,year}=req.body||{};
    if([arxiv,doi,title,text,year].some(v=>v!==undefined&&typeof v!=='string'))return res.status(400).json({error:'참고 문헌 정보를 확인해 주세요.'});
    try{res.json(await resolveReference({arxiv,doi,title,text,year},{pool,external:paper.origin!=='web'}))}
    catch(error){console.error('reference preview failed:',error.code||error.message);res.status(502).json({error:'참고 문헌 정보를 불러오지 못했습니다.'})}
  });
}
