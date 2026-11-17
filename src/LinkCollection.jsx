import React,{useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {ExternalLink,Search,Trash2} from 'lucide-react';

// 링크 모음(planning/link-collection.md): 여러 줄 붙여 넣기로 주소를 모으고, 저장한 날짜별로 보인다.
// 제목을 누르면 원본을 새 탭으로 열고, 같은 주소를 PDF로 저장한 문서가 있으면 `PDF로 저장됨 ✓`으로 그 문서를 연다.
const URL_IN_LINE=/https?:\/\/[^\s<>"'`]+/i;
const host=url=>{try{return new URL(url).hostname}catch{return ''}};
function dayLabel(iso){
  const day=new Date(iso),today=new Date(),key=d=>d.toDateString(),yesterday=new Date(today);yesterday.setDate(today.getDate()-1);
  return key(day)===key(today)?'오늘':key(day)===key(yesterday)?'어제':day.toLocaleDateString('ko-KR',{year:'numeric',month:'long',day:'numeric'});
}

export default function LinkCollection({api,json,onError}){
  const [links,setLinks]=useState(null),[draft,setDraft]=useState(''),[query,setQuery]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const load=()=>api('/api/links').then(setLinks).catch(e=>onError(e.message));
  useEffect(()=>{load()},[]);
  const count=draft.split(/\r?\n/).filter(line=>URL_IN_LINE.test(line)).length;
  async function add(e){
    e.preventDefault();if(!count)return;setBusy(true);setNotice('');
    try{const r=await api('/api/links',json('POST',{text:draft}));setDraft('');
      setNotice([`${r.added}개 추가`,r.existing&&`${r.existing}개는 이미 있음`,r.noUrl&&`${r.noUrl}줄은 주소가 없어 건너뜀`].filter(Boolean).join(', '));await load()}
    catch(err){onError(err.message)}finally{setBusy(false)}
  }
  async function remove(link){try{await api(`/api/links/${link.id}`,{method:'DELETE'});setLinks(old=>old.filter(x=>x.id!==link.id))}catch(err){onError(err.message)}}
  const q=query.trim().toLowerCase(),shown=(links||[]).filter(l=>!q||l.title.toLowerCase().includes(q)||l.url.toLowerCase().includes(q));
  const groups=[];for(const link of shown){const label=dayLabel(link.createdAt),last=groups.at(-1);if(last?.label===label)last.links.push(link);else groups.push({label,links:[link]})}
  return <div className="link-collection">
    <form className="link-input" onSubmit={add}>
      <textarea aria-label="추가할 링크" value={draft} onChange={e=>setDraft(e.target.value)} placeholder="링크를 붙여 넣으세요 (한 줄에 하나, 여러 줄 가능)" rows={3}/>
      <div className="link-input-actions">{notice&&<span className="muted" role="status">{notice}</span>}<button className="primary" disabled={busy||!count}>{busy?'추가하는 중…':`${count}개 추가`}</button></div>
    </form>
    <label className="searchbox link-search"><Search size={16}/><input aria-label="링크 검색" value={query} onChange={e=>setQuery(e.target.value)} placeholder="제목·주소로 검색"/></label>
    {links&&!shown.length&&<div className="empty"><h2>{q?'찾는 링크가 없습니다':'저장한 링크가 없습니다'}</h2><p>{q?'검색어를 바꿔 보세요.':'위 칸에 붙여 넣거나 확장 프로그램의 `링크만 저장`으로 모으세요.'}</p></div>}
    {groups.map(g=><section key={g.label} className="link-day"><h3>{g.label}</h3><ul>{g.links.map(l=><li key={l.id}>
      <a href={l.url} target="_blank" rel="noopener noreferrer" className="link-title" title={l.url}><ExternalLink size={14}/><span>{l.title||l.url}</span></a>
      <span className="muted link-site">{l.siteName||host(l.url)}</span>
      {l.captureItemId&&<Link className="link-saved" to={`/paper/${l.captureItemId}`}>PDF로 저장됨 ✓</Link>}
      <button className="icon" aria-label={`${l.title||l.url} 링크 삭제`} title="삭제" onClick={()=>remove(l)}><Trash2 size={15}/></button>
    </li>)}</ul></section>)}
  </div>;
}
