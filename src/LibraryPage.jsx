import React, {useEffect,useRef,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {BookOpen,PanelLeft,Library,Search,Plus,Upload,Folder,Trash2,Star,ChevronDown,ChevronRight,Info,RotateCcw,Tag} from 'lucide-react';

export default function LibraryPage({api,json,IconButton}) {
  const [papers,setPapers]=useState([]),[folders,setFolders]=useState([]),[view,setView]=useState('recent');
  const [query,setQuery]=useState(''),[tagFilter,setTagFilter]=useState(''),[arxiv,setArxiv]=useState('');
  const [showImport,setShowImport]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[collapsed,setCollapsed]=useState(false);
  const [editing,setEditing]=useState(null),[organization,setOrganization]=useState({folders:[],tags:[]}),[tagInput,setTagInput]=useState('');
  const [draftTitle,setDraftTitle]=useState(''),[draftNote,setDraftNote]=useState('');
  const [folderName,setFolderName]=useState(''),[creatingFolder,setCreatingFolder]=useState(false);
  const fileInput=useRef();const navigate=useNavigate();
  async function load(){try{const [rows,dirs]=await Promise.all([api(`/api/papers${view==='trash'?'?trash=1':''}`),api('/api/folders')]);setPapers(rows);setFolders(dirs)}catch(e){setError(e.message)}}
  useEffect(()=>{load()},[view]);
  async function upload(e){if(!e.target.files[0])return;setError('');setBusy(true);try{const data=new FormData();data.append('file',e.target.files[0]);const p=await api('/api/papers',{method:'POST',body:data});navigate(`/paper/${p.id}`)}catch(err){setError(err.message)}finally{setBusy(false);e.target.value=''}}
  async function importArxiv(e){e.preventDefault();setBusy(true);setError('');try{const p=await api('/api/import/arxiv',json('POST',{id:arxiv}));navigate(`/paper/${p.id}`)}catch(err){setError(err.message)}finally{setBusy(false)}}
  async function addFolder(e){e.preventDefault();try{await api('/api/folders',json('POST',{name:folderName}));setFolderName('');setCreatingFolder(false);await load()}catch(err){setError(err.message)}}
  async function editOrganization(p){try{setOrganization(await api(`/api/papers/${p.id}/organization`));setEditing(p);setDraftTitle(p.title);setDraftNote(p.note||'');setTagInput('')}catch(err){setError(err.message)}}
  async function saveOrganization(e){e.preventDefault();try{await api(`/api/papers/${editing.id}`,json('PATCH',{title:draftTitle.trim(),note:draftNote}));await api(`/api/papers/${editing.id}/organization`,json('PUT',organization));setEditing(null);await load()}catch(err){setError(err.message)}}
  async function update(p,data){try{await api(`/api/papers/${p.id}`,json('PATCH',data));await load()}catch(err){setError(err.message)}}
  async function trash(p){try{await api(`/api/papers/${p.id}/${view==='trash'?'restore':'trash'}`,{method:'POST'});await load()}catch(err){setError(err.message)}}
  const currentFolder=folders.find(f=>f.id===view);
  const shown=papers.filter(p=>(view==='recent'||view==='all'||view==='trash'||p.folders.includes(view))&&p.title.toLowerCase().includes(query.toLowerCase())&&(!tagFilter||p.tags.includes(tagFilter)));
  const tags=[...new Set(papers.flatMap(p=>p.tags))].sort();
  return <div className="library-app"><aside className={'library-nav '+(collapsed?'collapsed':'')}>
    <IconButton title={collapsed?'사이드바 펼치기':'사이드바 접기'} onClick={()=>setCollapsed(!collapsed)}><PanelLeft/></IconButton>
    <div className="nav-section"><button aria-label="최근 열어본 논문" className={'nav-item '+(view==='recent'?'active':'')} onClick={()=>setView('recent')}><BookOpen/><span>최근 열어본 논문</span></button>
      <button aria-label="라이브러리 검색" className="nav-item" onClick={()=>document.getElementById('search')?.focus()}><Search/><span>라이브러리 검색</span></button>
      <button aria-label="라이브러리" className={'nav-item '+(view==='all'?'active':'')} onClick={()=>setView('all')}><Library/><span>라이브러리</span></button>
      <button aria-label="새 폴더" className="nav-item" onClick={()=>setCreatingFolder(true)}><Plus/><span>새 폴더</span></button>
      {folders.map(f=><button key={f.id} className={'nav-item folder-item '+(view===f.id?'active':'')} title={f.name} onClick={()=>setView(f.id)}><Folder/><span>{f.name}</span></button>)}
    </div><div className="nav-bottom"><button aria-label="휴지통" className={'nav-item '+(view==='trash'?'active':'')} onClick={()=>setView('trash')}><Trash2/><span>휴지통</span></button><button className="nav-item" onClick={async()=>{await api('/api/auth/logout',{method:'POST'});window.location.href='/'}}><span>로그아웃</span></button></div>
  </aside><main className="library-main"><div className="breadcrumb">라이브러리 <ChevronRight size={14}/> {currentFolder?.name||({'recent':'최근 열어본 논문','all':'전체 논문','trash':'휴지통'}[view])}</div>
    <h1>{currentFolder?.name||({'recent':'최근 열어본 논문','all':'전체 논문','trash':'휴지통'}[view])} <Info size={16}/></h1>
    <div className="library-toolbar"><div className="searchbox"><Search size={17}/><input id="search" placeholder="논문 검색" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <label className="tag-filter"><Tag size={15}/><select aria-label="태그로 필터" value={tagFilter} onChange={e=>setTagFilter(e.target.value)}><option value="">모든 태그</option>{tags.map(t=><option key={t}>{t}</option>)}</select></label>
      <div className="upload-controls"><button className="primary" onClick={()=>fileInput.current.click()} disabled={busy}><Upload size={15}/>{busy?'가져오는 중…':'논문 업로드'}</button><button className="primary split" aria-label="가져오기 옵션" onClick={()=>setShowImport(!showImport)}><ChevronDown size={16}/></button></div><input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden onChange={upload}/>
    </div>
    {showImport&&<form className="import-box" onSubmit={importArxiv}><label htmlFor="arxiv">arXiv ID 또는 주소</label><div><input id="arxiv" value={arxiv} onChange={e=>setArxiv(e.target.value)} placeholder="예: 1706.03762" required/><button className="primary" disabled={busy}>가져오기</button></div></form>}
    {error&&<div className="error" role="alert">{error}<button onClick={()=>setError('')} aria-label="오류 닫기">×</button></div>}
    <div className="table-wrap"><table><thead><tr><th>제목</th><th>레이팅</th><th>노트</th><th>태그</th><th>마지막 접근</th><th>관리</th></tr></thead><tbody>
      {shown.map(p=><tr key={p.id}><td><Link to={`/paper/${p.id}`}><Library size={16}/> {p.title}</Link></td><td><div className="stars">{[1,2,3,4,5].map(n=><button key={n} aria-label={`${p.title} ${n}점`} onClick={()=>update(p,{rating:p.rating===n?0:n})}><Star size={16} fill={n<=p.rating?'#e8b94f':'none'}/></button>)}</div></td><td className="note-cell">{p.note||'—'}</td><td>{p.tags.join(', ')||'—'}</td><td>{(p.last_opened_at||p.created_at).slice(0,10)}</td><td className="row-actions">{view!=='trash'&&<IconButton title={`${p.title} 정리`} onClick={()=>editOrganization(p)}><Folder/></IconButton>}<IconButton title={`${p.title} ${view==='trash'?'복원':'휴지통으로 이동'}`} onClick={()=>trash(p)}>{view==='trash'?<RotateCcw/>:<Trash2/>}</IconButton></td></tr>)}
    </tbody></table>{shown.length===0&&<div className="empty"><BookOpen size={32}/><h2>{view==='trash'?'휴지통이 비어 있습니다':'논문이 없습니다'}</h2><p>{query||tagFilter?'검색 조건을 바꿔 보세요.':'PDF를 업로드하거나 arXiv에서 논문을 가져오세요.'}</p></div>}</div>
  </main>
  {creatingFolder&&<div className="dialog-backdrop"><form className="dialog" onSubmit={addFolder}><h2>새 폴더</h2><label>폴더 이름<input autoFocus value={folderName} onChange={e=>setFolderName(e.target.value)} maxLength={100} required/></label><div className="dialog-actions"><button type="button" onClick={()=>setCreatingFolder(false)}>취소</button><button className="primary">만들기</button></div></form></div>}
  {editing&&<div className="dialog-backdrop"><form className="dialog" onSubmit={saveOrganization}><h2>논문 정리</h2><label>제목<input value={draftTitle} onChange={e=>setDraftTitle(e.target.value)} maxLength={500} required/></label><label>노트<textarea className="note" value={draftNote} onChange={e=>setDraftNote(e.target.value)} maxLength={10000}/></label><strong>폴더</strong><div className="folder-choices">{folders.length===0&&<p className="muted">만든 폴더가 없습니다.</p>}{folders.map(f=><label key={f.id}><input type="checkbox" checked={organization.folders.includes(f.id)} onChange={e=>setOrganization({...organization,folders:e.target.checked?[...organization.folders,f.id]:organization.folders.filter(id=>id!==f.id)})}/>{f.name}</label>)}</div><label>태그<div className="tag-entry"><input value={tagInput} onChange={e=>setTagInput(e.target.value)} placeholder="태그 입력" onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();const t=tagInput.trim();if(t&&!organization.tags.includes(t))setOrganization({...organization,tags:[...organization.tags,t]});setTagInput('')}}}/><button type="button" onClick={()=>{const t=tagInput.trim();if(t&&!organization.tags.includes(t))setOrganization({...organization,tags:[...organization.tags,t]});setTagInput('')}}>추가</button></div></label><div className="chips">{organization.tags.map(t=><button type="button" key={t} onClick={()=>setOrganization({...organization,tags:organization.tags.filter(x=>x!==t)})}>{t} ×</button>)}</div><div className="dialog-actions"><button type="button" onClick={()=>setEditing(null)}>취소</button><button className="primary">저장</button></div></form></div>}
  </div>
}
