import React,{useState} from 'react';
import {Link} from 'react-router-dom';

export default function ReaderLibrary({papers,folders,api,json,onRefresh}){
  const [folder,setFolder]=useState('all'),[query,setQuery]=useState(''),[rating,setRating]=useState('0'),[name,setName]=useState(''),[error,setError]=useState('');
  const shown=papers.filter(p=>(folder==='all'||folder==='recent'||p.folders.includes(folder))&&p.title.toLowerCase().includes(query.toLowerCase())&&p.rating>=Number(rating));
  if(folder==='recent')shown.sort((a,b)=>(b.last_opened_at||b.created_at).localeCompare(a.last_opened_at||a.created_at));
  async function create(e){e.preventDefault();try{await api('/api/folders',json('POST',{name}));setName('');onRefresh()}catch(err){setError(err.message)}}
  return <><Link to="/">라이브러리 전체 보기</Link><input aria-label="라이브러리 검색" placeholder="논문 검색" value={query} onChange={e=>setQuery(e.target.value)}/><label>별점 <select aria-label="별점 필터" value={rating} onChange={e=>setRating(e.target.value)}><option value="0">전체</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n}점 이상</option>)}</select></label><div className="reader-folders"><button onClick={()=>setFolder('all')}>전체 논문</button><button onClick={()=>setFolder('recent')}>최근 열어본 논문</button>{folders.map(f=><button key={f.id} onClick={()=>setFolder(f.id)}>{f.name}</button>)}</div><form onSubmit={create}><input aria-label="새 폴더 이름" value={name} onChange={e=>setName(e.target.value)} placeholder="새 폴더 이름"/><button disabled={!name.trim()}>새 폴더</button></form>{error&&<p role="alert">{error}</p>}{shown.map(p=>p.has_pdf?<Link key={p.id} to={`/paper/${p.id}`}>{p.title}</Link>:<span key={p.id}>{p.title} · PDF 없음</span>)}</>;
}
