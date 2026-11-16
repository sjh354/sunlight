import React,{useState} from 'react';
import {Link,useParams} from 'react-router-dom';
import {ArrowUpRight,BookOpen,FileX,Plus,Search,Star,X} from 'lucide-react';
import {RatingFilter} from './fields.jsx';
import {folderTree} from './folders.js';

// 리더 왼쪽의 라이브러리: 검색, 전체·최근·폴더 탭, 별점 필터, 논문 목록(지금 읽는 논문 강조).
export default function ReaderLibrary({papers,folders,api,json,onRefresh}){
  const {id}=useParams();
  const [folder,setFolder]=useState('all'),[query,setQuery]=useState(''),[rating,setRating]=useState(0),[name,setName]=useState(''),[creating,setCreating]=useState(false),[error,setError]=useState('');
  const shown=papers.filter(p=>(folder==='all'||folder==='recent'||p.folders.includes(folder))&&p.title.toLowerCase().includes(query.toLowerCase())&&p.rating>=rating);
  if(folder==='recent')shown.sort((a,b)=>(b.last_opened_at||b.created_at).localeCompare(a.last_opened_at||a.created_at));
  async function create(e){e.preventDefault();try{await api('/api/folders',json('POST',{name}));setName('');setCreating(false);setError('');onRefresh()}catch(err){setError(err.message)}}
  const tabs=[['all','전체'],['recent','최근'],...folderTree(folders).map(f=>[f.id,f.path])];
  return <div className="reader-lib">
    <label className="searchbox"><Search size={15}/><input aria-label="라이브러리 검색" placeholder="논문 검색" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label="검색어 지우기" onClick={()=>setQuery('')}><X size={14}/></button>}</label>
    <div className="reader-lib-tabs" role="tablist" aria-label="목록">
      {tabs.map(([value,label])=><button type="button" role="tab" key={value} aria-selected={folder===value} title={label} onClick={()=>setFolder(value)}>{label}</button>)}
      <button type="button" className="tab-add" aria-label="새 폴더" title="새 폴더" onClick={()=>setCreating(!creating)}><Plus/></button>
    </div>
    {creating&&<form className="reader-lib-new" onSubmit={create}><input autoFocus aria-label="새 폴더 이름" value={name} onChange={e=>setName(e.target.value)} placeholder="새 폴더 이름" maxLength={100}/><button className="primary" disabled={!name.trim()}>만들기</button></form>}
    {error&&<p role="alert" className="reader-lib-error">{error}</p>}
    <div className="reader-lib-bar"><span>{shown.length}편</span><RatingFilter value={rating} onChange={setRating}/></div>
    <ul className="reader-lib-list">
      {shown.map(p=><li key={p.id}>{p.has_pdf
        ?<Link to={`/paper/${p.id}`} className={p.id===id?'current':''} aria-current={p.id===id?'page':undefined}><BookOpen/><span className="title">{p.title}</span>{p.rating>0&&<span className="rating"><Star/>{p.rating}</span>}</Link>
        :<span className="no-pdf" title="PDF가 없어 열 수 없습니다. 라이브러리에서 PDF를 가져오세요."><FileX/><span className="title">{p.title}</span><small>PDF 없음</small></span>}</li>)}
    </ul>
    {shown.length===0&&<p className="reader-lib-empty">{papers.length?'조건에 맞는 논문이 없습니다.':'라이브러리가 비어 있습니다.'}</p>}
    <Link className="reader-lib-all" to="/">라이브러리 전체 보기<ArrowUpRight/></Link>
  </div>;
}
