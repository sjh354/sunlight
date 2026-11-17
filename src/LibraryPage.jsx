import React, {useEffect,useRef,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {BookOpen,PanelLeft,Library,Search,Plus,Upload,Folder,Trash2,Star,ChevronDown,ChevronRight,RotateCcw,Network,X,Link2,Globe,ArrowUpDown,MoreHorizontal,CheckCheck} from 'lucide-react';
import {CatalogSearch} from './Catalog.jsx';
import LibraryGraph from './LibraryGraph.jsx';
import ResizeHandle from './ResizeHandle.jsx';
import PaperDetails from './PaperDetails.jsx';
import FolderSuggestion,{FolderPath} from './FolderSuggestion.jsx';
import useOutsideClose from './useOutsideClose.js';
import LinkCollection from './LinkCollection.jsx';
import UserPage from './UserPage.jsx';
import {getPreference,savePreference,usePreference} from './preferences.js';
import {MAX_FOLDER_DEPTH,folderAncestors,folderCounts,folderSubtree,folderTree,moveTargets} from './folders.js';

const isFolderId=view=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(view);
// 휴지통 항목은 30일 뒤 자동으로 영구 삭제된다(server/db/account-data.js).
const daysLeft=deletedAt=>Math.max(0,30-Math.floor((Date.now()-Date.parse(deletedAt))/86400000));
import {Dropdown,RatingFilter,TagFilter} from './fields.jsx';

// 사이드바 폴더 줄의 ⋯ 메뉴: 하위 폴더 만들기(5단계 미만일 때), 이름 바꾸기, 옮기기, 삭제.
function FolderMenu({folder,onAction}){
  const [open,setOpen]=useState(false),box=useOutsideClose(open,()=>setOpen(false));
  const item=(action,label)=><button role="menuitem" onClick={()=>{setOpen(false);onAction(action,folder)}}>{label}</button>;
  return <div className="folder-menu" ref={box} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}} onKeyDown={e=>{if(e.key==='Escape')setOpen(false)}}>
    <button className="icon" aria-label={`${folder.name} 폴더 메뉴`} aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(!open)}><MoreHorizontal/></button>
    {open&&<div className="menu" role="menu">{folder.depth+1<MAX_FOLDER_DEPTH&&item('create','하위 폴더 만들기')}{item('rename','이름 바꾸기')}{item('move','옮기기')}{item('delete','삭제')}</div>}
  </div>;
}

function AddMenu({busy,onUpload,onArxiv,onCatalog}){
  const [open,setOpen]=useState(false),box=useOutsideClose(open,()=>setOpen(false));
  const item=(icon,label,hint,action)=><button role="menuitem" onClick={()=>{setOpen(false);action()}}>{icon}<span><b>{label}</b><small>{hint}</small></span></button>;
  return <div className="add-menu" ref={box} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}} onKeyDown={e=>{if(e.key==='Escape')setOpen(false)}}>
    <button className="primary" aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={()=>setOpen(!open)}><Plus size={16}/>{busy?'가져오는 중…':'논문 추가'}<ChevronDown size={15}/></button>
    {open&&<div className="menu" role="menu">{item(<Upload/>,'PDF 업로드','내 컴퓨터의 PDF 파일',onUpload)}{item(<Link2/>,'arXiv에서 가져오기','arXiv ID 또는 주소',onArxiv)}{item(<Globe/>,'공용 논문 검색','수집된 논문을 찾아 읽을 목록에 추가',onCatalog)}</div>}
  </div>;
}

export default function LibraryPage({api,json,IconButton,initialView}) {
  // 시작 화면·정렬·사이드바와 정보 패널 폭은 계정에 기억한다. 휴지통·사용자 페이지는 시작 화면으로 기억하지 않는다.
  const [papers,setPapers]=useState([]),[folders,setFolders]=useState([]),[view,setView]=useState(()=>{const v=initialView||getPreference('library.view','all');return v==='links'?'recent':v}),[me,setMe]=useState(null);
  const viewShown=useRef(false);
  // 링크 모음은 `나중에 볼 문서` 안의 `링크` 탭에 둔다(planning/link-collection.md). 예전에 링크 모음 화면을 시작 화면으로 기억했으면 링크 탭으로 연다.
  const [recentTab,setRecentTab]=useState(()=>!initialView&&getPreference('library.view','all')==='links'?'links':'docs'),[linkCount,setLinkCount]=useState(null);
  const linksTab=view==='recent'&&recentTab==='links';
  useEffect(()=>{if(view==='recent')api('/api/links').then(rows=>setLinkCount(rows.length)).catch(()=>{})},[view]);
  useEffect(()=>{if(!viewShown.current){viewShown.current=true;return}if(view!=='trash'&&view!=='me')savePreference('library.view',view)},[view]);
  const [sort,setSort]=usePreference('library.sort','opened');
  const [query,setQuery]=useState(''),[tagFilter,setTagFilter]=useState([]),[ratingFilter,setRatingFilter]=useState(0),[arxiv,setArxiv]=useState('');
  const [importDialog,setImportDialog]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[collapsed,setCollapsed]=usePreference('library.navCollapsed',false);
  const [selected,setSelected]=useState(null),[navWidth,setNavWidth]=usePreference('library.navWidth',232),[detailsWidth,setDetailsWidth]=usePreference('library.detailsWidth',320);
  const [mobileNav,setMobileNav]=useState(false);
  const [folderName,setFolderName]=useState(''),[folderDialog,setFolderDialog]=useState(null),[moveTarget,setMoveTarget]=useState(''),[openFolders,setOpenFolders]=usePreference('library.openFolders',[]),[graphRevision,setGraphRevision]=useState(0);
  // 폴더마다 든 논문 수(하위 폴더 포함). 휴지통 화면은 휴지통 논문만 받으므로 다른 화면에서 받은 목록으로 센 값을 둔다.
  const [counts,setCounts]=useState(()=>new Map());
  async function addGraphPaper(node){setBusy(true);try{const paper=await api('/api/import/arxiv',json('POST',{id:node.arxiv_id}));navigate(`/paper/${paper.id}`,{state:{imported:true}})}catch(err){setError(err.message)}finally{setBusy(false)}}
  // 읽을 목록 추가·빼기는 화면(목록·그래프 노드)에 바로 보이고, 서버 반영과 목록·그래프 다시 받기는 화면을 비우지 않고 조용히 한다. 실패하면 되돌리고 알린다.
  // readingOverrides: 그래프 노드에 덮어쓸 논문 상태. 키는 그래프 노드 id(work id) 또는 서재 항목 id.
  const [readingOverrides,setReadingOverrides]=useState(()=>new Map()),[pendingReading,setPendingReading]=useState(null);
  const setOverride=(key,value)=>setReadingOverrides(old=>{const next=new Map(old);if(value)next.set(key,value);else next.delete(key);return next});
  async function addReading(node){
    setOverride(node.id,{in_reading_list:true});setPendingReading(node.id);
    try{const item=await api('/api/reading-list',json('POST',{workId:node.id}));await load();setOverride(node.id,{id:item.id,in_reading_list:true});setSelected(s=>s?.external&&s.id===node.id?{...item}:s);setGraphRevision(x=>x+1)}
    catch(err){setOverride(node.id,null);setError(err.message)}finally{setPendingReading(null)}
  }
  async function toggleReading(p){
    const enabled=!p.in_reading_list,mark=value=>setPapers(old=>old.map(x=>x.id===p.id?{...x,in_reading_list:value}:x));
    mark(enabled);setOverride(p.id,{in_reading_list:enabled});
    try{await api(`/api/papers/${p.id}/reading-list`,json('PUT',{enabled}));await load();setGraphRevision(x=>x+1)}
    catch(err){mark(p.in_reading_list);setOverride(p.id,null);setError(err.message)}
  }
  async function attachPdf(p){setBusy(true);setError('');try{const paper=await api('/api/import/arxiv',json('POST',{id:p.arxiv_id}));navigate(`/paper/${paper.id}`,{state:{imported:true}})}catch(err){setError(err.message)}finally{setBusy(false)}}
  const fileInput=useRef();const navigate=useNavigate();
  // 사이드바 아래쪽 사용자 버튼의 이름. 표시 이름이 없으면 Google 이메일을 쓴다.
  useEffect(()=>{api('/api/me').then(setMe).catch(()=>{})},[]);
  const userName=me?.profile?.displayName||me?.email||me?.name||'사용자';
  async function purge(p){if(!window.confirm(`'${p.title}'을(를) 영구 삭제할까요? 하이라이트·주석·노트·대화도 함께 삭제되며 되돌릴 수 없습니다.`))return;try{await api(`/api/papers/${p.id}`,{method:'DELETE'});await load()}catch(err){setError(err.message)}}
  async function load(){try{const [rows,dirs]=await Promise.all([api(`/api/papers${view==='trash'?'?trash=1':''}`),api('/api/folders')]);setPapers(rows);setFolders(dirs);if(view!=='trash')setCounts(folderCounts(dirs,rows));if(isFolderId(view)&&!dirs.some(f=>f.id===view))setView('all')}catch(e){setError(e.message)}}
  useEffect(()=>{load()},[view]);
  // 폴더를 보는 중에 추가한 논문은 그 폴더에 넣는다. 이미 다른 폴더에 있던 논문이면 이 폴더로 옮기고, 태그는 그대로 둔다.
  async function placeInFolder(id){if(!isFolderId(view))return;const org=await api(`/api/papers/${id}/organization`);if(org.folders[0]!==view)await api(`/api/papers/${id}/organization`,json('PUT',{folders:[view],tags:org.tags}))}
  async function upload(e){if(!e.target.files[0])return;setError('');setBusy(true);try{const data=new FormData();data.append('file',e.target.files[0]);const p=await api('/api/papers',{method:'POST',body:data});await placeInFolder(p.id);navigate(`/paper/${p.id}`,{state:{imported:true}})}catch(err){setError(err.message)}finally{setBusy(false);e.target.value=''}}
  async function importArxiv(e){e.preventDefault();setBusy(true);setError('');try{const p=await api('/api/import/arxiv',json('POST',{id:arxiv}));await placeInFolder(p.id);navigate(`/paper/${p.id}`,{state:{imported:true}})}catch(err){setError(err.message)}finally{setBusy(false)}}
  // 폴더 대화상자: create(parent가 있으면 그 안에), rename, move. 삭제는 확인 창으로 묻는다.
  function folderAction(mode,folder){
    if(mode==='delete')return deleteFolder(folder);
    setFolderName(mode==='rename'?folder.name:'');setMoveTarget(folder?.parent_id||'');setFolderDialog({mode,folder:mode==='create'?null:folder,parent:mode==='create'?folder:null});
  }
  async function submitFolder(e){e.preventDefault();const d=folderDialog;try{
    if(d.mode==='create'){await api('/api/folders',json('POST',{name:folderName,parentId:d.parent?.id||null}));if(d.parent)setOpenFolders(open=>[...new Set([...open,d.parent.id])])}
    else await api(`/api/folders/${d.folder.id}`,json('PATCH',d.mode==='rename'?{name:folderName}:{parentId:moveTarget||null}));
    setFolderDialog(null);setFolderName('');await load()}catch(err){setError(err.message)}}
  async function deleteFolder(folder){
    const inner=folderSubtree(folders,folder.id).size-1;
    if(!window.confirm(`'${folder.name}' 폴더${inner?`와 하위 폴더 ${inner}개`:''}를 삭제할까요? 안에 있던 논문은 라이브러리에 남습니다.`))return;
    try{await api(`/api/folders/${folder.id}`,{method:'DELETE'});await load()}catch(err){setError(err.message)}
  }
  async function update(p,data){try{await api(`/api/papers/${p.id}`,json('PATCH',data));await load()}catch(err){setError(err.message)}}
  async function trash(p){try{await api(`/api/papers/${p.id}/${view==='trash'?'restore':'trash'}`,{method:'POST'});if(selected?.id===p.id)setSelected(null);await load()}catch(err){setError(err.message)}}
  const currentFolder=folders.find(f=>f.id===view);
  // 라이브러리는 폴더 화면처럼 폴더에 든 논문 대신 맨 위 폴더를 보인다. 검색어·필터를 쓰면 폴더 안 논문까지 모두 찾는다.
  const searching=Boolean(query||tagFilter.length||ratingFilter);
  const matchesFilters=p=>p.title.toLowerCase().includes(query.toLowerCase())&&(!tagFilter.length||p.tags.some(t=>tagFilter.includes(t)))&&p.rating>=ratingFilter;
  const shown=papers.filter(p=>((view==='recent'&&p.in_reading_list)||(view==='all'&&(p.has_pdf||p.in_reading_list)&&(searching||!p.folders.length))||view==='trash'||p.folders.includes(view))&&matchesFilters(p)).sort((a,b)=>sort==='title'?a.title.localeCompare(b.title):sort==='added'?b.created_at.localeCompare(a.created_at):(b.last_opened_at||'').localeCompare(a.last_opened_at||''));
  const tags=[...new Set(papers.flatMap(p=>p.tags))].sort(),tree=folderTree(folders);
  // 폴더 안에 들어가면 바로 아래 하위 폴더를, 라이브러리에서는 맨 위 폴더를 논문 목록 위에 보인다.
  // 툴바의 논문 수: 폴더 화면은 하위 폴더에 든 논문까지 합친 수(필터 적용), 다른 화면은 목록에 보이는 수.
  const subtree=isFolderId(view)?folderSubtree(folders,view):null;
  const resultCount=subtree?papers.filter(p=>p.folders.some(id=>subtree.has(id))&&matchesFilters(p)).length:shown.length;
  const childFolders=isFolderId(view)?tree.filter(f=>f.parent_id===view):view==='all'&&!searching?tree.filter(f=>f.depth===0):[];
  // 폴더 제안(planning/auto-organize.md): 받기는 그 폴더에 넣고, 거절은 자동 제안에서 빼며, 제안 받기는 사용자 크레딧으로 하나를 요청한다.
  const [suggesting,setSuggesting]=useState(null);
  const setSuggestion=(id,folderSuggestion)=>setPapers(old=>old.map(x=>x.id===id?{...x,folderSuggestion}:x));
  async function acceptSuggestion(p,folderId){try{await api(`/api/papers/${p.id}/organization`,json('PUT',{folders:[folderId],tags:p.tags}));await load()}catch(e){setError(e.message)}}
  // 열 제목 `폴더` 옆 버튼: 목록에 보이는 제안을 모두 받는다. 하나씩 넣고 끝나면(중간에 실패해도) 목록을 다시 받는다.
  const [acceptingAll,setAcceptingAll]=useState(false);
  async function acceptAllSuggestions(list){setAcceptingAll(true);try{for(const p of list)await api(`/api/papers/${p.id}/organization`,json('PUT',{folders:[p.folderSuggestion.folderId],tags:p.tags}))}catch(e){setError(e.message)}finally{await load();setAcceptingAll(false)}}
  async function dismissSuggestion(p){try{await api(`/api/papers/${p.id}/folder-suggestion`,{method:'DELETE'});setSuggestion(p.id,null)}catch(e){setError(e.message)}}
  async function requestSuggestion(p){setSuggesting(p.id);try{const r=await api(`/api/papers/${p.id}/folder-suggestion`,json('POST',{}));setSuggestion(p.id,r.folderId?r:null);if(!r.folderId)setError(`맞는 폴더를 찾지 못했습니다. ${r.reason||''}`.trim())}catch(e){setError(e.message)}finally{setSuggesting(null)}}
  // 끌어서 폴더에 넣기: 논문 줄은 그 폴더로 옮기고, 폴더(사이드바·표의 하위 폴더 줄)는 그 폴더 아래로 옮긴다. 사이드바 `폴더` 머리글에 놓은 폴더는 맨 위로 간다.
  // 폴더는 자기 안이나 5단계를 넘는 곳에는 놓을 수 없다(moveTargets). 터치 기기는 끌기를 지원하지 않는다.
  const dragged=useRef(null),[dropTarget,setDropTarget]=useState(null);
  const canDrop=target=>{const d=dragged.current;if(!d)return false;if(d.kind==='paper')return target!=='root'&&!d.paper.folders.includes(target);return target==='root'?Boolean(folders.find(f=>f.id===d.id)?.parent_id):moveTargets(folders,d.id).some(f=>f.id===target)&&folders.find(f=>f.id===d.id)?.parent_id!==target};
  async function dropOn(target){const d=dragged.current;dragged.current=null;setDropTarget(null);if(!d)return;
    try{if(d.kind==='paper')await api(`/api/papers/${d.paper.id}/organization`,json('PUT',{folders:[target],tags:d.paper.tags}));else await api(`/api/folders/${d.id}`,json('PATCH',{parentId:target==='root'?null:target}));await load()}catch(e){setError(e.message)}}
  const dragProps=item=>({draggable:true,onDragStart:e=>{dragged.current=item;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',item.kind==='paper'?item.paper.title:item.name)},onDragEnd:()=>{dragged.current=null;setDropTarget(null)}});
  const dropProps=target=>({onDragOver:e=>{if(!canDrop(target))return;e.preventDefault();e.dataTransfer.dropEffect='move';if(dropTarget!==target)setDropTarget(target)},onDragLeave:e=>{if(!e.currentTarget.contains(e.relatedTarget))setDropTarget(t=>t===target?null:t)},onDrop:e=>{e.preventDefault();if(canDrop(target))dropOn(target)}});
  const dropClass=target=>dropTarget===target?' drop-target':'';
  const folderParts=id=>{const f=folders.find(x=>x.id===id);return f?[...folderAncestors(folders,id).map(a=>a.name),f.name]:null};
  const pendingSuggestions=view==='trash'||!folders.length?[]:shown.filter(p=>!p.folders.length&&p.folderSuggestion&&folderParts(p.folderSuggestion.folderId));
  const suggestionProps=p=>({paper:p,parts:p.folderSuggestion&&folderParts(p.folderSuggestion.folderId),busy:suggesting===p.id,onAccept:acceptSuggestion,onDismiss:dismissSuggestion,onRequest:requestSuggestion});
  // 펼친 폴더 아래만 사이드바에 보인다. 폴더에 들어가면 그 상위 폴더들을 한 번 펼쳐 둔다(이후 접을 수 있다).
  const openSet=new Set(openFolders),visibleFolders=tree.filter(f=>folderAncestors(folders,f.id).every(a=>openSet.has(a.id)));
  useEffect(()=>{const missing=folderAncestors(folders,view).map(f=>f.id).filter(id=>!openFolders.includes(id));if(missing.length)setOpenFolders(open=>[...new Set([...open,...missing])])},[view,folders]);
  const toggleFolder=id=>setOpenFolders(open=>open.includes(id)?open.filter(x=>x!==id):[...open,id]);
  // 저장 뒤 다시 불러온 목록의 값을 정보 패널에 보여준다.
  const ownDetail=selected&&!selected.external?papers.find(p=>p.id===selected.id):null;
  const detail=ownDetail?{...ownDetail,arxiv_id:ownDetail.arxiv_id||selected.arxiv_id}:selected;
  return <div className="library-app"><button className="mobile-nav-toggle icon" aria-label="메뉴 열기" onClick={()=>setMobileNav(true)}><PanelLeft/></button>{mobileNav&&<button className="mobile-nav-backdrop" aria-label="메뉴 닫기" onClick={()=>setMobileNav(false)}/>}<aside style={{width:collapsed?65:navWidth}} className={'library-nav '+(collapsed?'collapsed ':'')+(mobileNav?'mobile-open':'')} onClick={e=>{if(e.target.closest('.nav-item'))setMobileNav(false)}}>
    <button className="mobile-nav-close" aria-label="메뉴 닫기" onClick={()=>setMobileNav(false)}><X/></button><IconButton title={collapsed?'사이드바 펼치기':'사이드바 접기'} onClick={()=>setCollapsed(!collapsed)}><PanelLeft/></IconButton>
    <div className="nav-section"><button aria-label="나중에 볼 문서" className={'nav-item '+(view==='recent'?'active':'')} onClick={()=>setView('recent')}><BookOpen/><span>나중에 볼 문서</span></button>
      <button aria-label="라이브러리" className={'nav-item '+(view==='all'?'active':'')} onClick={()=>setView('all')}><Library/><span>라이브러리</span></button>
      <button aria-label="그래프" className={'nav-item '+(view==='graph'?'active':'')} onClick={()=>{setSelected(null);setView('graph')}}><Network/><span>그래프</span></button>
      <div className={"nav-heading"+dropClass('root')} {...dropProps('root')}><span>폴더</span><button className="icon" title="새 폴더" aria-label="새 폴더" onClick={()=>folderAction('create',null)}><Plus/></button></div>
      {visibleFolders.map(f=>{const open=openSet.has(f.id);return <div key={f.id} className={'folder-row'+dropClass(f.id)} style={{'--depth':f.depth}} {...dragProps({kind:'folder',id:f.id,name:f.name})} {...dropProps(f.id)}>
        {f.hasChildren&&<button className={'folder-toggle'+(open?' open':'')} aria-label={`${f.name} ${open?'접기':'펼치기'}`} aria-expanded={open} onClick={()=>toggleFolder(f.id)}><ChevronRight/></button>}
        <button className={'nav-item folder-item '+(view===f.id?'active':'')} title={f.path} onClick={()=>setView(f.id)}><Folder/><span>{f.name}</span>{counts.get(f.id)>0&&<small className="nav-count" aria-hidden="true">{counts.get(f.id)}</small>}</button><FolderMenu folder={f} onAction={folderAction}/></div>})}
    </div><div className="nav-bottom"><button aria-label="사용자 페이지" title={userName} className={'nav-item user-entry '+(view==='me'?'active':'')} onClick={()=>{setSelected(null);setView('me')}}><i className="avatar" aria-hidden="true">{[...userName][0]?.toUpperCase()}</i><span>{userName}</span></button></div>
  </aside><ResizeHandle edge="right" label="사이드바 폭 조절" width={collapsed?65:navWidth} min={200} max={400} onWidth={w=>{setNavWidth(w);setCollapsed(false)}} onCollapse={()=>setCollapsed(true)}/><main className={'library-main'+(view==='graph'?' graph-view':'')}>
    <div className="library-head"><h1>{currentFolder?<>{folderAncestors(folders,view).map(f=><React.Fragment key={f.id}><button className="crumb" onClick={()=>setView(f.id)}>{f.name}</button><span className="crumb-sep">/</span></React.Fragment>)}{currentFolder.name}</>:({'recent':'나중에 볼 문서','all':'라이브러리','trash':'휴지통','graph':'그래프','me':'사용자 페이지'}[view])}</h1>
    {!['graph','trash','me'].includes(view)&&!linksTab&&<AddMenu busy={busy} onUpload={()=>fileInput.current.click()} onArxiv={()=>setImportDialog('arxiv')} onCatalog={()=>setImportDialog('catalog')}/>}</div>
    <input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden onChange={upload}/>
    {view==='recent'&&<div className="view-tabs" role="tablist" aria-label="나중에 볼 문서 보기">{[['docs','문서'],['links','링크']].map(([key,label])=><button key={key} role="tab" aria-selected={recentTab===key} className={recentTab===key?'active':''} onClick={()=>{setSelected(null);setRecentTab(key)}}>{label}{key==='links'&&linkCount!=null&&<span className="tab-count">{linkCount}</span>}</button>)}</div>}
    {!['graph','me'].includes(view)&&!linksTab&&<div className="library-toolbar"><label className="searchbox"><Search size={16}/><input id="search" aria-label="논문 검색" placeholder="제목으로 검색" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label="검색어 지우기" onClick={()=>setQuery('')}><X size={14}/></button>}</label>
      <RatingFilter value={ratingFilter} onChange={setRatingFilter}/>
      <TagFilter tags={tags} selected={tagFilter} onChange={setTagFilter}/>
      <Dropdown className="filter" icon={<ArrowUpDown/>} label="정렬" value={sort} onChange={setSort} options={[{value:'opened',label:'마지막 조회 순'},{value:'added',label:'추가한 순'},{value:'title',label:'제목 순'}]}/><span className="result-count">{resultCount}편</span>
    </div>}
    {error&&<div className="error" role="alert">{error}<button onClick={()=>setError('')} aria-label="오류 닫기">×</button></div>}
    {linksTab?<LinkCollection api={api} json={json} onError={setError} onCount={setLinkCount}/>:view==='me'?<UserPage api={api} json={json} onOpenTrash={()=>setView('trash')} onProfile={profile=>setMe(current=>({...current,profile}))}/>:view==='graph'?<LibraryGraph api={api} selected={selected} revision={graphRevision} overrides={readingOverrides} tags={tags} folders={folders} onSelect={node=>setSelected(node?(node.paper||{...node,external:true}):null)}/>:<div className="table-wrap"><table><thead><tr><th>제목</th><th>레이팅</th><th>노트</th><th>태그</th><th>폴더{pendingSuggestions.length>0&&<button type="button" className="icon accept-all" title={`폴더 제안 ${pendingSuggestions.length}개 모두 받기`} aria-label={`폴더 제안 ${pendingSuggestions.length}개 모두 받기`} disabled={acceptingAll} onClick={()=>acceptAllSuggestions(pendingSuggestions)}><CheckCheck/></button>}</th><th>{view==='trash'?'자동 삭제':'마지막 접근'}</th><th className="row-actions" aria-label="관리"></th></tr></thead><tbody>
      {childFolders.map(f=><tr key={f.id} className={"folder-entry"+dropClass(f.id)} onClick={()=>setView(f.id)} {...dragProps({kind:'folder',id:f.id,name:f.name})} {...dropProps(f.id)}><td colSpan={7}><button type="button" className="folder-entry-link" onClick={e=>{e.stopPropagation();setView(f.id)}}><Folder size={16}/> {f.name}</button><span className="folder-count">{counts.get(f.id)||0}편</span></td></tr>)}
      {shown.map(p=><tr key={p.id} className={selected?.id===p.id?'selected':''} {...(view==='trash'?{}:dragProps({kind:'paper',paper:p}))} onClick={e=>{if(!e.target.closest("a,button"))setSelected(p)}}><td>{p.has_pdf?<><Library size={16}/> <Link className="paper-title-link" to={`/paper/${p.id}`}>{p.webCapture&&<span className="muted">웹 · </span>}{p.title}</Link></>:<button className="reading-item" onClick={()=>setSelected(p)}><Library size={16}/> {p.title} <span className="muted">· PDF 없음</span></button>}</td><td data-label="레이팅"><div className="stars">{[1,2,3,4,5].map(n=><button key={n} aria-label={`${p.title} ${n}점`} onClick={()=>update(p,{rating:p.rating===n?0:n})}><Star size={16} style={{fill:n<=p.rating?'var(--accent)':'none',color:n<=p.rating?'var(--accent)':undefined}}/></button>)}</div></td><td data-label="노트" className="note-cell card-hidden">{p.note||'—'}</td><td data-label="태그">{p.tags.length?<div className="tag-list">{p.tags.map(t=><span key={t} title={t}>{t}</span>)}</div>:'—'}</td><td data-label="폴더" className="card-hidden">{p.folders.length?<div className="tag-list folder-list">{/* 상위 폴더까지 경로로 보인다. 칸이 좁으면 폴더 이름들이 함께 줄고, 전체 경로는 도움말로 보인다. */}{p.folders.map(id=>tree.find(f=>f.id===id)).filter(Boolean).map(f=><span key={f.id} title={f.path}><Folder size={12}/><FolderPath parts={folderParts(f.id)}/></span>)}</div>:view==='trash'||!folders.length?'—':<FolderSuggestion {...suggestionProps(p)}/>}</td><td data-label={view==='trash'?'자동 삭제':'마지막 접근'} className={'date-cell'+(view==='trash'?'':' card-hidden')}>{view==='trash'&&p.deleted_at?`${daysLeft(p.deleted_at)}일 후 삭제`:(p.last_opened_at||p.created_at).slice(0,10)}</td><td className="row-actions"><IconButton title={`${p.title} ${view==='trash'?'복원':'휴지통으로 이동'}`} onClick={()=>trash(p)}>{view==='trash'?<RotateCcw/>:<Trash2/>}</IconButton>{view==='trash'&&<IconButton title={`${p.title} 영구 삭제`} className="danger" onClick={()=>purge(p)}><X/></IconButton>}</td></tr>)}
    </tbody></table>{shown.length===0&&!childFolders.length&&<div className="empty"><BookOpen size={32}/><h2>{view==='trash'?'휴지통이 비어 있습니다':'논문이 없습니다'}</h2><p>{query||tagFilter.length||ratingFilter?'검색 조건을 바꿔 보세요.':'논문 추가에서 PDF를 업로드하거나 arXiv에서 가져오세요.'}</p></div>}</div>}
  </main>{detail&&<><ResizeHandle edge="left" label="논문 정보 폭 조절" width={detailsWidth} min={260} max={640} onWidth={setDetailsWidth} onCollapse={()=>setSelected(null)}/><aside className="library-details" style={{width:detailsWidth}}><PaperDetails key={detail.id} paper={detail} folders={folders} busy={busy||pendingReading===detail.id} api={api} json={json} onSaved={load} onClose={()=>setSelected(null)} onAddReading={addReading} onToggleReading={toggleReading} onImport={detail.external?addGraphPaper:attachPdf} onError={setError} folderSuggestion={!detail.external&&!detail.folders?.length&&folders.length&&view!=='trash'?suggestionProps(detail):null}/></aside></>}
  {folderDialog&&<div className="dialog-backdrop"><form className="dialog" onSubmit={submitFolder}><h2>{folderDialog.mode==='create'?(folderDialog.parent?`'${folderDialog.parent.name}' 안에 새 폴더`:'새 폴더'):folderDialog.mode==='rename'?'폴더 이름 바꾸기':`'${folderDialog.folder.name}' 옮기기`}</h2>
    {folderDialog.mode==='move'?<div className="field"><span className="field-label">옮길 위치</span><Dropdown className="move-target" label="옮길 위치" value={moveTarget} onChange={setMoveTarget} options={[{value:'',label:'맨 위'},...moveTargets(folders,folderDialog.folder.id).map(f=>({value:f.id,label:f.path}))]}/></div>
      :<label>폴더 이름<input autoFocus value={folderName} onChange={e=>setFolderName(e.target.value)} maxLength={100} required/></label>}
    <div className="dialog-actions"><button type="button" onClick={()=>setFolderDialog(null)}>취소</button><button className="primary">{folderDialog.mode==='create'?'만들기':folderDialog.mode==='rename'?'바꾸기':'옮기기'}</button></div></form></div>}
  {importDialog&&<div className="dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setImportDialog(null)}}><div className={'dialog'+(importDialog==='catalog'?' wide':'')} role="dialog" aria-label={importDialog==='arxiv'?'arXiv에서 가져오기':'공용 논문 검색'}><div className="dialog-title"><h2>{importDialog==='arxiv'?'arXiv에서 가져오기':'공용 논문 검색'}</h2><button className="icon" aria-label="닫기" onClick={()=>setImportDialog(null)}><X/></button></div>
    {importDialog==='arxiv'?<form className="import-box" onSubmit={importArxiv}><label htmlFor="arxiv">arXiv ID 또는 주소</label><div><input id="arxiv" autoFocus value={arxiv} onChange={e=>setArxiv(e.target.value)} placeholder="예: 1706.03762" required/><button className="primary" disabled={busy}>{busy?'가져오는 중…':'가져오기'}</button></div></form>:<CatalogSearch api={api} json={json} navigate={navigate} onPlace={placeInFolder} onAdded={load}/>}</div></div>}
  </div>
}
