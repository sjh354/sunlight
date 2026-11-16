import React,{useEffect,useState} from 'react';
import {AlertTriangle,ExternalLink} from 'lucide-react';
import {unmatchedStatus} from './LibraryGraph.jsx';

const TYPES={article:'논문',preprint:'프리프린트','book-chapter':'책 챕터',book:'책',dissertation:'학위 논문',review:'리뷰',dataset:'데이터셋'};

// 최근 연도별 피인용 수를 막대로 보인다.
function CitationBars({counts}){
  const shown=counts.slice(-10),max=Math.max(1,...shown.map(c=>c.count));
  return <div className="citation-bars" role="img" aria-label={`연도별 피인용: ${shown.map(c=>`${c.year}년 ${c.count}회`).join(', ')}`}>
    {shown.map(c=><div key={c.year} title={`${c.year}년 ${c.count.toLocaleString()}회`}><span style={{height:`${Math.max(4,c.count/max*100)}%`}}/><small>{String(c.year).slice(2)}</small></div>)}
  </div>;
}

// OpenAlex에서 모은 서지 정보(읽기 전용). 아직 모으지 않았으면 아무것도 보이지 않는다.
// tags·onTags를 주면 키워드를 눌러 태그에 넣고 뺀다(대소문자 무시).
export default function WorkMetadata({api,url,tags,onTags}){
  const [m,setM]=useState(null),[info,setInfo]=useState(null),[allAuthors,setAllAuthors]=useState(false),[fullAbstract,setFullAbstract]=useState(false);
  useEffect(()=>{let live=true;setM(null);setInfo(null);api(url).then(r=>{if(live){setM(r.metadata);setInfo(r.info||null)}}).catch(()=>{});return()=>{live=false}},[url]);
  // 내 논문이면 식별자 링크·피인용·인용 그래프 연결 상태도 받는다(값이 없는 항목은 숨김).
  const link=(href,text)=><a href={href} target="_blank" rel="noopener noreferrer">{text}</a>;
  const rows=info?[['DOI',info.doi&&link(`https://doi.org/${info.doi}`,info.doi)],['arXiv',info.arxiv_id&&link(`https://arxiv.org/abs/${info.arxiv_id}`,info.arxiv_id)],['OpenAlex',info.openalex_id&&link(info.openalex_id,info.openalex_id.replace('https://openalex.org/',''))],['피인용',info.citation_count!=null&&info.citation_count.toLocaleString()],['인용 그래프',unmatchedStatus[info.link_status]]].filter(([,v])=>v):[];
  const ids=rows.length>0&&<dl className="details-meta paper-ids">{rows.map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>;
  if(!m)return ids||null;
  const authors=allAuthors?m.authors:m.authors.slice(0,5),more=m.author_count-authors.length;
  const percentile=m.citation_percentile!=null&&Math.max(1,Math.round((1-m.citation_percentile)*100));
  const summary=[m.publication_year,TYPES[m.work_type]||m.work_type,m.venue].filter(Boolean).join(' · ');
  return <>{ids}<section className="work-metadata" aria-label="서지 정보">
    <h4 className="meta-title">서지 정보 <small>OpenAlex</small></h4>
    {m.is_retracted&&<p className="retracted"><AlertTriangle size={14}/>철회된 논문입니다.</p>}
    {summary&&<p className="meta-summary">{summary}</p>}
    {m.authors.length>0&&<div className="meta-row"><span className="field-label">저자</span><ul className="meta-authors">{authors.map((a,i)=><li key={i}>{a.name}{a.institutions.length>0&&<small> · {a.institutions.map(x=>x.name).join(', ')}</small>}</li>)}</ul>
      {more>0&&<small className="muted">외 {more}명 </small>}{m.authors.length>5&&<button type="button" className="text-button" onClick={()=>setAllAuthors(!allAuthors)}>{allAuthors?'접기':'더 보기'}</button>}</div>}
    {m.topic&&<div className="meta-row"><span className="field-label">분야</span><p>{[m.topic.field,m.topic.subfield,m.topic.name].filter(Boolean).join(' › ')}</p></div>}
    {m.keywords.length>0&&<div className="meta-row"><span className="field-label">키워드</span><div className="tag-list">{m.keywords.map(k=>{if(!onTags)return <span key={k}>{k}</span>;const same=t=>t.toLowerCase()===k.toLowerCase(),on=tags.some(same);
      return <button type="button" key={k} className={'keyword-toggle'+(on?' on':'')} aria-pressed={on} aria-label={`${k} 태그${on?'에서 빼기':'에 추가'}`} onClick={()=>onTags(on?tags.filter(t=>!same(t)):[...tags,k])}><span>{k}</span><b aria-hidden="true">{on?'−':'+'}</b></button>})}</div></div>}
    {(percentile||m.fwci!=null)&&<div className="meta-row"><span className="field-label">영향력</span><p>{percentile&&<>같은 해·분야 피인용 상위 {percentile}%</>}{percentile&&m.fwci!=null&&' · '}{m.fwci!=null&&<>FWCI {m.fwci.toFixed(2)}</>}</p></div>}
    {m.counts_by_year.length>1&&<div className="meta-row"><span className="field-label">연도별 피인용</span><CitationBars counts={m.counts_by_year}/></div>}
    {m.abstract&&<div className="meta-row"><span className="field-label">초록</span><p className={'meta-abstract'+(fullAbstract?'':' clamped')}>{m.abstract}</p>{m.abstract.length>280&&<button type="button" className="text-button" onClick={()=>setFullAbstract(!fullAbstract)}>{fullAbstract?'접기':'더 보기'}</button>}</div>}
    {m.oa_url&&<a className="text-link" href={m.oa_url} target="_blank" rel="noopener noreferrer">공개 PDF<ExternalLink/></a>}
  </section></>;
}
