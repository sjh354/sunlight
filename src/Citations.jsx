import React,{useEffect,useState} from 'react';
import {ChevronDown,ExternalLink} from 'lucide-react';
import {parseReference} from './references.js';

const LINK=/(?:arXiv\s+preprint\s+)?arXiv:\s?(\d{4}\.\d{4,5})(?:v\d+)?|https?:\/\/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?|https?:\/\/(?:dx\.)?doi\.org\/(10\.\S+)|\bdoi:\s?(10\.\S+)|(https?:\/\/[^\s<>]+)/gi;

// 참고 문헌 글에서 arXiv ID·DOI·URL을 짧은 링크로 바꾼다.
export function linkedReference(text){
  const parts=[];let last=0;
  for(const m of text.matchAll(LINK)){
    const [raw,arxiv,arxivUrl,doiUrl,doi,url]=m,trail=(raw.match(/[.,;)]+$/)||[''])[0];
    const id=arxiv||arxivUrl,d=(doiUrl||doi||'').replace(/[.,;)]+$/,'');
    const href=id?`https://arxiv.org/abs/${id}`:d?`https://doi.org/${d}`:url.replace(/[.,;)]+$/,'');
    let label='링크';if(id)label='arXiv';else if(d)label='DOI';else{try{label=new URL(href).hostname.replace(/^www\./,'')}catch{}}
    parts.push(text.slice(last,m.index),<a key={m.index} className="ref-link" href={href} target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()}>{label}<ExternalLink/></a>,trail);
    last=m.index+raw.length;
  }
  parts.push(text.slice(last));
  return parts;
}

function useRelations(api,path,direction,active){
  const [state,setState]=useState({items:[],offset:0,more:true,loading:false,error:'',loaded:false});
  async function load(){if(state.loading)return;setState(s=>({...s,loading:true,error:''}));try{const r=await api(`${path}?direction=${direction}&offset=${state.offset}`);setState(s=>({items:[...s.items,...r.items],offset:s.offset+r.items.length,more:r.more,loading:false,error:'',loaded:true}))}catch(e){setState(s=>({...s,loading:false,error:e.message,loaded:true}))}}
  useEffect(()=>{if(active&&!state.loaded)load()},[active]);
  return [state,load];
}

function RelationList({state,load,empty}){
  // 제목을 모르는 항목(공용 목록에 없는 참고 문헌)은 보여 줄 정보가 없어 뺀다.
  return <>{state.items.filter(item=>item.title).map((item,i)=><div className="relation-item" key={item.id||item.openalex_id||i}><a href={item.openalex_id} target="_blank" rel="noopener noreferrer">{item.title}</a>{item.citation_count!=null&&<small>피인용 {item.citation_count.toLocaleString()}</small>}</div>)}
    {state.loading&&<p className="muted">불러오는 중…</p>}{state.error&&<p role="alert" className="muted">{state.error}</p>}
    {state.loaded&&!state.loading&&!state.items.some(item=>item.title)&&!state.error&&<p className="muted">{empty}</p>}
    {state.more&&state.loaded&&!state.loading&&<button className="more" onClick={load}>더 보기</button>}</>;
}

function Section({title,count,open,onToggle,children}){
  return <section className={'citation-section'+(open?' open':'')}><button className="citation-head" aria-expanded={open} onClick={onToggle}><ChevronDown/>{title}{count!=null&&<span className="count">{count}</span>}</button>{open&&<div className="citation-body">{children}</div>}</section>;
}

// 참고 문헌과 피인용 논문은 한 번에 하나만 펼친다. 처음 펼칠 때 관계를 불러온다.
export default function Citations({api,id,references,onReference}){
  const [open,setOpen]=useState('outgoing'),path=`/api/papers/${id}/catalog-references`;
  const [outgoing,loadOutgoing]=useRelations(api,path,'outgoing',open==='outgoing'&&!references.length);
  const [incoming,loadIncoming]=useRelations(api,path,'incoming',open==='incoming');
  const toggle=name=>setOpen(old=>old===name?null:name);
  return <div className="citations">
    <Section title="참고 문헌" count={references.length||null} open={open==='outgoing'} onToggle={()=>toggle('outgoing')}>
      {references.length?references.map(ref=>{const parsed=parseReference(ref.text),url=parsed.url||ref.links?.[0];return <div className="relation-item" key={ref.key||ref.number}><button className="reference-title" title="본문 인용 위치로 이동" onClick={()=>onReference(ref)}>{parsed.title||ref.text}</button>{parsed.year&&<small>{parsed.year}</small>}{url&&<a className="reference-source" href={url} target="_blank" rel="noopener noreferrer">원문 보기 <ExternalLink/></a>}</div>})
        :<RelationList state={outgoing} load={loadOutgoing} empty="수집된 참고 문헌이 없습니다."/>}
    </Section>
    <Section title="피인용 논문" open={open==='incoming'} onToggle={()=>toggle('incoming')}><RelationList state={incoming} load={loadIncoming} empty="수집된 피인용 논문이 없습니다."/></Section>
  </div>;
}
