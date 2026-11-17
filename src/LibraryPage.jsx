import React, {useEffect,useRef,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {BookOpen,PanelLeft,Library,Search,Plus,Upload,Folder,Trash2,Star,ChevronDown,ChevronRight,RotateCcw,Network,X,Link2,Globe,ArrowUpDown,MoreHorizontal,CheckCheck,SlidersHorizontal,ChevronLeft} from 'lucide-react';
import {CatalogSearch} from './Catalog.jsx';
import LibraryGraph from './LibraryGraph.jsx';
import ResizeHandle from './ResizeHandle.jsx';
import PaperDetails from './PaperDetails.jsx';
import FolderSuggestion,{FolderPath} from './FolderSuggestion.jsx';
import useOutsideClose from './useOutsideClose.js';
import LinkCollection from './LinkCollection.jsx';
import UserPage from './UserPage.jsx';
import {getPreference,savePreference,usePreference} from './preferences.js';
import {MAX_FOLDER_DEPTH,folderAncestors,folderSubtree,folderTotals,folderTree,moveTargets} from './folders.js';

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

// 표의 열(planning/screens.md S1). 제목·선택·관리 칸은 항상 보이고, 나머지는 `보기 설정`에서 켜고 끄며 계정에 기억한다.
const COLUMNS=[['rating','레이팅'],['note','노트'],['summary','3줄 요약'],['tags','태그'],['folder','폴더'],['authors','저자'],['venue','학회'],['year','발행 연도'],['opened','마지막 접근']];
const DEFAULT_COLUMNS=['rating','note','summary','tags','folder','opened'],PAGE_SIZES=[10,20,50,100];
// 3줄 요약 칸: 줄마다 앞의 이름표(**문제** 등)를 떼고 마크다운 기호를 뺀다. 칸에는 첫 줄, 도움말에는 이름표를 붙인 세 줄을 보인다.
const summaryLines=text=>String(text||'').split(/\n+/).map(line=>{const m=line.match(/^\*\*([^*]+)\*\*\s*(.*)$/);return {label:m?m[1]:'',text:(m?m[2]:line).replace(/[*_`]/g,'').trim()}}).filter(l=>l.text);

// 툴바 `보기 설정`: 페이지당 개수와 표시할 열.
function ViewMenu({columns,onColumns,pageSize,onPageSize}){
  const [open,setOpen]=useState(false),box=useOutsideClose(open,()=>setOpen(false));
  const toggle=key=>onColumns(COLUMNS.map(([k])=>k).filter(k=>k===key?!columns.includes(k):columns.includes(k)));
  return <div className="view-menu" ref={box} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}} onKeyDown={e=>{if(e.key==='Escape')setOpen(false)}}>
    <button type="button" className="filter" aria-label="보기 설정" title="보기 설정" aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(!open)}><SlidersHorizontal/></button>
    {open&&<div className="menu view-menu-panel" role="dialog" aria-label="보기 설정">
      <div className="view-menu-label">페이지당 개수</div>
      <div className="page-size-choices">{PAGE_SIZES.map(n=><button key={n} type="button" aria-pressed={pageSize===n} className={pageSize===n?'active':''} onClick={()=>onPageSize(n)}>{n}</button>)}</div>
      <div className="view-menu-label">표시할 열</div>
      <label className="column-choice"><input type="checkbox" checked disabled/>제목</label>
      {COLUMNS.map(([key,label])=><label key={key} className="column-choice"><input type="checkbox" checked={columns.includes(key)} onChange={()=>toggle(key)}/>{label}</label>)}
    </div>}
  </div>;
}

// 선택한 논문을 한꺼번에 옮길 폴더 메뉴. `폴더에서 빼기`는 폴더 밖 라이브러리로 돌려놓는다.
function MoveMenu({folders,disabled,onMove}){
  const [open,setOpen]=useState(false),box=useOutsideClose(open,()=>setOpen(false));
  const item=(key,label,id)=><button key={key} role="menuitem" onClick={()=>{setOpen(false);onMove(id)}}>{label}</button>;
  return <div className="move-menu" ref={box} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}} onKeyDown={e=>{if(e.key==='Escape')setOpen(false)}}>
    <button type="button" disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(!open)}><Folder size={15}/>폴더로 옮기기<ChevronDown size={15}/></button>
    {open&&<div className="menu" role="menu">{folderTree(folders).map(f=>item(f.id,f.path,f.id))}{item('none','폴더에서 빼기',null)}</div>}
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
  useEffect(()=>{if(view==='recent')api('/api/links/count').then(r=>setLinkCount(r.count)).catch(()=>{})},[view]);
  useEffect(()=>{if(!viewShown.current){viewShown.current=true;return}if(view!=='trash'&&view!=='me')savePreference('library.view',view)},[view]);
  const [sort,setSort]=usePreference('library.sort','opened');
  const [query,setQuery]=useState(''),[tagFilter,setTagFilter]=useState([]),[ratingFilter,setRatingFilter]=useState(0),[arxiv,setArxiv]=useState('');
  const [importDialog,setImportDialog]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[collapsed,setCollapsed]=usePreference('library.navCollapsed',false);
  const [selected,setSelected]=useState(null),[navWidth,setNavWidth]=usePreference('library.navWidth',232),[detailsWidth,setDetailsWidth]=usePreference('library.detailsWidth',320);
  const [mobileNav,setMobileNav]=useState(false);
  const [folderName,setFolderName]=useState(''),[folderDialog,setFolderDialog]=useState(null),[moveTarget,setMoveTarget]=useState(''),[openFolders,setOpenFolders]=usePreference('library.openFolders',[]),[graphRevision,setGraphRevision]=useState(0);
  // 목록은 서버가 걸러 정렬한 한 페이지다(/api/library). 검색어는 입력이 멈춘 뒤 250ms에 보낸다.
  // 화면·검색·필터·정렬·페이지당 개수가 바뀌면 첫 페이지로 돌아간다(listKey가 바뀌면 page가 1).
  const [columns,setColumns]=usePreference('library.columns',DEFAULT_COLUMNS),[pageSize,setPageSize]=usePreference('library.pageSize',20);
  const [total,setTotal]=useState(0),[subtreeTotal,setSubtreeTotal]=useState(null),[tags,setTags]=useState([]),[searchQuery,setSearchQuery]=useState('');
  useEffect(()=>{const timer=setTimeout(()=>setSearchQuery(query.trim()),250);return()=>clearTimeout(timer)},[query]);
  const listKey=JSON.stringify([view,searchQuery,tagFilter,ratingFilter,sort,pageSize]);
  const [pageState,setPageState]=useState({key:listKey,page:1}),page=pageState.key===listKey?pageState.page:1;
  const setPage=n=>setPageState({key:listKey,page:n});
  const loadSeq=useRef(0),tagsFor=useRef(null),mainRef=useRef();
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
    // 정보 패널의 논문은 지금 페이지 목록에 없을 수 있으므로(그래프·다른 페이지) 패널 값도 함께 바꾼다.
    const enabled=!p.in_reading_list,mark=value=>{setPapers(old=>old.map(x=>x.id===p.id?{...x,in_reading_list:value}:x));setSelected(s=>s&&!s.external&&s.id===p.id?{...s,in_reading_list:value}:s)};
    mark(enabled);setOverride(p.id,{in_reading_list:enabled});
    try{await api(`/api/papers/${p.id}/reading-list`,json('PUT',{enabled}));await loadList();setGraphRevision(x=>x+1)}
    catch(err){mark(p.in_reading_list);setOverride(p.id,null);setError(err.message)}
  }
  async function attachPdf(p){setBusy(true);setError('');try{const paper=await api('/api/import/arxiv',json('POST',{id:p.arxiv_id}));navigate(`/paper/${paper.id}`,{state:{imported:true}})}catch(err){setError(err.message)}finally{setBusy(false)}}
  const fileInput=useRef();const navigate=useNavigate();
  // 사이드바 아래쪽 사용자 버튼의 이름. 표시 이름이 없으면 Google 이메일을 쓴다.
  useEffect(()=>{api('/api/me').then(setMe).catch(()=>{})},[]);
  const userName=me?.profile?.displayName||me?.email||me?.name||'사용자';
  async function purge(p){if(!window.confirm(`'${p.title}'을(를) 영구 삭제할까요? 하이라이트·주석·노트·대화도 함께 삭제되며 되돌릴 수 없습니다.`))return;try{await api(`/api/papers/${p.id}`,{method:'DELETE'});await load()}catch(err){setError(err.message)}}
  // 목록(한 페이지)만 받는다. 페이지·검색·필터·정렬이 바뀔 때는 이것만 부른다. 늦게 온 이전 응답은 버린다.
  // 태그 목록은 처음, 휴지통 안팎을 오갈 때, withTags일 때(논문을 고친 뒤)만 함께 받는다.
  // 그래프·사용자 페이지는 목록 대신 태그만 쓰므로 태그가 이미 있으면 부르지 않고, 없으면 첫 페이지 10편과 함께 받는다.
  async function loadList({withTags=false}={}){
    const listed=!['graph','me'].includes(view),trash=view==='trash',wantTags=withTags||tagsFor.current!==trash;
    if(!listed&&!wantTags)return;
    const seq=++loadSeq.current,params=new URLSearchParams({view:listed?view:'all',page:String(listed?page:1),pageSize:String(listed?pageSize:10),sort});
    if(listed){if(searchQuery)params.set('q',searchQuery);for(const t of tagFilter)params.append('tag',t);if(ratingFilter)params.set('rating',String(ratingFilter))}
    if(wantTags)params.set('tags','1');
    try{
      const result=await api(`/api/library?${params}`);if(seq!==loadSeq.current)return;
      if(result.tags){setTags(result.tags);tagsFor.current=trash}
      if(!listed)return;
      setPapers(result.items);setTotal(result.total);setSubtreeTotal(result.subtreeTotal??null);
      if(page>1&&!result.items.length&&result.total)setPage(Math.ceil(result.total/pageSize));
    }catch(e){if(seq===loadSeq.current)setError(e.message)}
  }
  // 폴더 목록(폴더별 논문 수 포함)은 처음과 폴더·논문 정리를 바꾼 뒤에만 받는다.
  async function loadFolders(){try{const dirs=await api('/api/folders');setFolders(dirs);if(isFolderId(view)&&!dirs.some(f=>f.id===view))setView('all')}catch(e){setError(e.message)}}
  // 논문·폴더를 바꾼 뒤: 목록·태그·폴더를 모두 다시 받는다.
  async function load(){await Promise.all([loadList({withTags:true}),loadFolders()])}
  useEffect(()=>{loadList()},[listKey,page]);
  useEffect(()=>{loadFolders()},[]);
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
  // 별점은 그 줄만 바꾼다. 별점 필터를 쓰는 중이면 목록 구성이 바뀔 수 있어 목록을 다시 받는다.
  async function update(p,data){try{await api(`/api/papers/${p.id}`,json('PATCH',data));if(ratingFilter)await loadList();else setPapers(old=>old.map(x=>x.id===p.id?{...x,...data}:x))}catch(err){setError(err.message)}}
  async function trash(p){try{await api(`/api/papers/${p.id}/${view==='trash'?'restore':'trash'}`,{method:'POST'});if(selected?.id===p.id)setSelected(null);await load()}catch(err){setError(err.message)}}
  const currentFolder=folders.find(f=>f.id===view);
  // 라이브러리는 폴더 화면처럼 폴더에 든 논문 대신 맨 위 폴더를 보인다. 검색어·필터를 쓰면 폴더 안 논문까지 모두 찾는다.
  const searching=Boolean(searchQuery||tagFilter.length||ratingFilter);
  const shown=papers,tree=folderTree(folders),counts=folderTotals(folders);
  // 툴바의 논문 수: 폴더 화면은 하위 폴더에 든 논문까지 합친 수(필터 적용), 다른 화면은 조건에 맞는 전체 수.
  const resultCount=subtreeTotal??total,pageCount=Math.max(1,Math.ceil(total/pageSize));
  const goPage=n=>{setPage(n);mainRef.current?.scrollTo({top:0})};
  // 첫 페이지에서만, 폴더 안이면 바로 아래 하위 폴더를, 라이브러리면 맨 위 폴더를 논문 목록 위에 보인다.
  const childFolders=page>1?[]:isFolderId(view)?tree.filter(f=>f.parent_id===view):view==='all'&&!searching?tree.filter(f=>f.depth===0):[];
  // 여러 논문 선택(이 페이지 안). 페이지·화면·필터가 바뀌면 선택을 푼다. 서버가 한 요청·한 트랜잭션으로 처리한다(/api/library/bulk).
  const [picked,setPicked]=useState(()=>new Set()),[bulkBusy,setBulkBusy]=useState(false);
  useEffect(()=>setPicked(new Set()),[listKey,page]);
  const togglePick=id=>setPicked(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next});
  const allPicked=shown.length>0&&shown.every(p=>picked.has(p.id));
  async function bulk(action,folderId){
    const list=shown.filter(p=>picked.has(p.id));if(!list.length)return;
    if(action==='purge'&&!window.confirm(`선택한 ${list.length}편을 영구 삭제할까요? 하이라이트·주석·노트·대화도 함께 삭제되며 되돌릴 수 없습니다.`))return;
    setBulkBusy(true);
    try{await api('/api/library/bulk',json('POST',action==='move'?{action,items:list.map(p=>({id:p.id,folderId:folderId||null}))}:{action,ids:list.map(p=>p.id)}))}catch(e){setError(e.message)}
    finally{if(action!=='move'&&action!=='reading'&&list.some(p=>p.id===selected?.id))setSelected(null);setPicked(new Set());await(action==='reading'?loadList():load());setBulkBusy(false);if(action==='reading')setGraphRevision(x=>x+1)}
  }
  const show=key=>columns.includes(key)||(key==='opened'&&view==='trash'),colCount=3+COLUMNS.filter(([key])=>show(key)).length;
  const pageNumbers=(()=>{const keep=new Set([1,pageCount]);for(let n=page-2;n<=page+2;n++)if(n>=1&&n<=pageCount)keep.add(n);const list=[...keep].sort((a,b)=>a-b);return list.flatMap((n,i)=>i&&n-list[i-1]>1?[-n,n]:[n])})();
  // 폴더 제안(planning/auto-organize.md): 받기는 그 폴더에 넣고, 거절은 자동 제안에서 빼며, 제안 받기는 사용자 크레딧으로 하나를 요청한다.
  const [suggesting,setSuggesting]=useState(null);
  const setSuggestion=(id,folderSuggestion)=>setPapers(old=>old.map(x=>x.id===id?{...x,folderSuggestion}:x));
  async function acceptSuggestion(p,folderId){try{await api(`/api/papers/${p.id}/organization`,json('PUT',{folders:[folderId],tags:p.tags}));await load()}catch(e){setError(e.message)}}
  // 열 제목 `폴더` 옆 버튼: 목록에 보이는 제안을 한 요청으로 모두 받고(논문마다 제안된 폴더로), 끝나면(실패해도) 목록을 다시 받는다.
  const [acceptingAll,setAcceptingAll]=useState(false);
  async function acceptAllSuggestions(list){setAcceptingAll(true);try{await api('/api/library/bulk',json('POST',{action:'move',items:list.map(p=>({id:p.id,folderId:p.folderSuggestion.folderId}))}))}catch(e){setError(e.message)}finally{await load();setAcceptingAll(false)}}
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
  </aside><ResizeHandle edge="right" label="사이드바 폭 조절" width={collapsed?65:navWidth} min={200} max={400} onWidth={w=>{setNavWidth(w);setCollapsed(false)}} onCollapse={()=>setCollapsed(true)}/><main ref={mainRef} className={'library-main'+(view==='graph'?' graph-view':'')}>
    <div className="library-head"><h1>{currentFolder?<>{folderAncestors(folders,view).map(f=><React.Fragment key={f.id}><button className="crumb" onClick={()=>setView(f.id)}>{f.name}</button><span className="crumb-sep">/</span></React.Fragment>)}{currentFolder.name}</>:({'recent':'나중에 볼 문서','all':'라이브러리','trash':'휴지통','graph':'그래프','me':'사용자 페이지'}[view])}</h1>
    {!['graph','trash','me'].includes(view)&&!linksTab&&<AddMenu busy={busy} onUpload={()=>fileInput.current.click()} onArxiv={()=>setImportDialog('arxiv')} onCatalog={()=>setImportDialog('catalog')}/>}</div>
    <input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden onChange={upload}/>
    {view==='recent'&&<div className="view-tabs" role="tablist" aria-label="나중에 볼 문서 보기">{[['docs','문서'],['links','링크']].map(([key,label])=><button key={key} role="tab" aria-selected={recentTab===key} className={recentTab===key?'active':''} onClick={()=>{setSelected(null);setRecentTab(key)}}>{label}{key==='links'&&linkCount!=null&&<span className="tab-count">{linkCount}</span>}</button>)}</div>}
    {!['graph','me'].includes(view)&&!linksTab&&<div className="library-toolbar"><label className="searchbox"><Search size={16}/><input id="search" aria-label="논문 검색" placeholder="제목으로 검색" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label="검색어 지우기" onClick={()=>setQuery('')}><X size={14}/></button>}</label>
      <RatingFilter value={ratingFilter} onChange={setRatingFilter}/>
      <TagFilter tags={tags} selected={tagFilter} onChange={setTagFilter}/>
      <Dropdown className="filter" icon={<ArrowUpDown/>} label="정렬" value={sort} onChange={setSort} options={[{value:'opened',label:'마지막 조회 순'},{value:'added',label:'추가한 순'},{value:'title',label:'제목 순'}]}/>
      <ViewMenu columns={columns} onColumns={setColumns} pageSize={pageSize} onPageSize={setPageSize}/><span className="result-count">{resultCount}편</span>
    </div>}
    {picked.size>0&&!['graph','me'].includes(view)&&!linksTab&&<div className="bulk-bar" role="toolbar" aria-label="선택한 논문 처리"><span><b>{picked.size}편</b> 선택</span>
      {view==='trash'?<><button type="button" disabled={bulkBusy} onClick={()=>bulk('restore')}><RotateCcw size={15}/>복원</button><button type="button" className="danger" disabled={bulkBusy} onClick={()=>bulk('purge')}><X size={15}/>영구 삭제</button></>
        :<>{folders.length>0&&<MoveMenu folders={folders} disabled={bulkBusy} onMove={id=>bulk('move',id)}/>}<button type="button" disabled={bulkBusy} onClick={()=>bulk('reading')}><BookOpen size={15}/>읽을 목록에 추가</button><button type="button" disabled={bulkBusy} onClick={()=>bulk('trash')}><Trash2 size={15}/>휴지통으로 이동</button></>}
      <button type="button" className="bulk-clear" onClick={()=>setPicked(new Set())}>선택 해제</button></div>}
    {error&&<div className="error" role="alert">{error}<button onClick={()=>setError('')} aria-label="오류 닫기">×</button></div>}
    {linksTab?<LinkCollection api={api} json={json} onError={setError} onCount={setLinkCount}/>:view==='me'?<UserPage api={api} json={json} onOpenTrash={()=>setView('trash')} onProfile={profile=>setMe(current=>({...current,profile}))}/>:view==='graph'?<LibraryGraph api={api} selected={selected} revision={graphRevision} overrides={readingOverrides} tags={tags} folders={folders} onSelect={node=>setSelected(node?(node.paper||{...node,external:true}):null)}/>:<div className="table-wrap"><table><thead><tr><th className="select-cell card-hidden"><input type="checkbox" aria-label="이 페이지 모두 선택" disabled={!shown.length} checked={allPicked} ref={el=>{if(el)el.indeterminate=picked.size>0&&!allPicked}} onChange={()=>setPicked(allPicked?new Set():new Set(shown.map(p=>p.id)))}/></th><th>제목</th>
      {show('rating')&&<th>레이팅</th>}{show('note')&&<th>노트</th>}{show('summary')&&<th>3줄 요약</th>}{show('tags')&&<th>태그</th>}
      {show('folder')&&<th>폴더{pendingSuggestions.length>0&&<button type="button" className="icon accept-all" title={`폴더 제안 ${pendingSuggestions.length}개 모두 받기`} aria-label={`폴더 제안 ${pendingSuggestions.length}개 모두 받기`} disabled={acceptingAll} onClick={()=>acceptAllSuggestions(pendingSuggestions)}><CheckCheck/></button>}</th>}
      {show('authors')&&<th>저자</th>}{show('venue')&&<th>학회</th>}{show('year')&&<th>발행 연도</th>}{show('opened')&&<th>{view==='trash'?'자동 삭제':'마지막 접근'}</th>}<th className="row-actions" aria-label="관리"></th></tr></thead><tbody>
      {childFolders.map(f=><tr key={f.id} className={"folder-entry"+dropClass(f.id)} onClick={()=>setView(f.id)} {...dragProps({kind:'folder',id:f.id,name:f.name})} {...dropProps(f.id)}><td colSpan={colCount}><button type="button" className="folder-entry-link" onClick={e=>{e.stopPropagation();setView(f.id)}}><Folder size={16}/> {f.name}</button><span className="folder-count">{counts.get(f.id)||0}편</span></td></tr>)}
      {shown.map(p=>{const lines=show('summary')?summaryLines(p.short_summary):[];return <tr key={p.id} className={(selected?.id===p.id?'selected':'')+(picked.has(p.id)?' picked':'')} {...(view==='trash'?{}:dragProps({kind:'paper',paper:p}))} onClick={e=>{if(!e.target.closest("a,button,input,label"))setSelected(p)}}><td className="select-cell card-hidden"><input type="checkbox" aria-label={`${p.title} 선택`} checked={picked.has(p.id)} onChange={()=>togglePick(p.id)}/></td><td className="title-cell">{p.has_pdf?<><Library size={16}/> <Link className="paper-title-link" to={`/paper/${p.id}`}>{p.webCapture&&<span className="muted">웹 · </span>}{p.title}</Link></>:<button className="reading-item" onClick={()=>setSelected(p)}><Library size={16}/> {p.title} <span className="muted">· PDF 없음</span></button>}</td>{show('rating')&&<td data-label="레이팅"><div className="stars">{[1,2,3,4,5].map(n=><button key={n} aria-label={`${p.title} ${n}점`} onClick={()=>update(p,{rating:p.rating===n?0:n})}><Star size={16} style={{fill:n<=p.rating?'var(--accent)':'none',color:n<=p.rating?'var(--accent)':undefined}}/></button>)}</div></td>}{show('note')&&<td data-label="노트" className="note-cell card-hidden">{p.note||'—'}</td>}
        {show('summary')&&<td data-label="3줄 요약" className="summary-cell card-hidden" title={lines.map(l=>l.label?`${l.label}: ${l.text}`:l.text).join('\n')}>{lines[0]?.text||'—'}</td>}
        {show('tags')&&<td data-label="태그">{p.tags.length?<div className="tag-list">{p.tags.map(t=><span key={t} title={t}>{t}</span>)}</div>:'—'}</td>}{show('folder')&&<td data-label="폴더" className="card-hidden">{p.folders.length?<div className="tag-list folder-list">{/* 상위 폴더까지 경로로 보인다. 칸이 좁으면 폴더 이름들이 함께 줄고, 전체 경로는 도움말로 보인다. */}{p.folders.map(id=>tree.find(f=>f.id===id)).filter(Boolean).map(f=><span key={f.id} title={f.path}><Folder size={12}/><FolderPath parts={folderParts(f.id)}/></span>)}</div>:view==='trash'||!folders.length?'—':<FolderSuggestion {...suggestionProps(p)}/>}</td>}
        {show('authors')&&<td data-label="저자" className="meta-cell card-hidden" title={p.first_author?`${p.first_author}${p.author_count>1?` 외 ${p.author_count-1}명`:''}`:undefined}>{p.first_author?`${p.first_author}${p.author_count>1?` 외 ${p.author_count-1}명`:''}`:'—'}</td>}
        {show('venue')&&<td data-label="학회" className="meta-cell card-hidden" title={p.venue||undefined}>{p.venue||'—'}</td>}
        {show('year')&&<td data-label="발행 연도" className="card-hidden">{p.publication_year||'—'}</td>}
        {show('opened')&&<td data-label={view==='trash'?'자동 삭제':'마지막 접근'} className={'date-cell'+(view==='trash'?'':' card-hidden')}>{view==='trash'&&p.deleted_at?`${daysLeft(p.deleted_at)}일 후 삭제`:(p.last_opened_at||p.created_at).slice(0,10)}</td>}<td className="row-actions"><IconButton title={`${p.title} ${view==='trash'?'복원':'휴지통으로 이동'}`} onClick={()=>trash(p)}>{view==='trash'?<RotateCcw/>:<Trash2/>}</IconButton>{view==='trash'&&<IconButton title={`${p.title} 영구 삭제`} className="danger" onClick={()=>purge(p)}><X/></IconButton>}</td></tr>})}
    </tbody></table>{shown.length===0&&!childFolders.length&&<div className="empty"><BookOpen size={32}/><h2>{view==='trash'?'휴지통이 비어 있습니다':'논문이 없습니다'}</h2><p>{query||tagFilter.length||ratingFilter?'검색 조건을 바꿔 보세요.':'논문 추가에서 PDF를 업로드하거나 arXiv에서 가져오세요.'}</p></div>}
      {pageCount>1&&<nav className="pagination" aria-label="페이지"><button type="button" aria-label="이전 페이지" disabled={page<=1} onClick={()=>goPage(page-1)}><ChevronLeft size={16}/></button>
        {pageNumbers.map(n=>n<0?<span key={n} className="page-gap">…</span>:<button key={n} type="button" aria-current={n===page?'page':undefined} className={n===page?'active':''} onClick={()=>goPage(n)}>{n}</button>)}
        <button type="button" aria-label="다음 페이지" disabled={page>=pageCount} onClick={()=>goPage(page+1)}><ChevronRight size={16}/></button></nav>}</div>}
  </main>{detail&&<><ResizeHandle edge="left" label="논문 정보 폭 조절" width={detailsWidth} min={260} max={640} onWidth={setDetailsWidth} onCollapse={()=>setSelected(null)}/><aside className="library-details" style={{width:detailsWidth}}><PaperDetails key={detail.id} paper={detail} folders={folders} busy={busy||pendingReading===detail.id} api={api} json={json} onSaved={load} onClose={()=>setSelected(null)} onAddReading={addReading} onToggleReading={toggleReading} onImport={detail.external?addGraphPaper:attachPdf} onError={setError} folderSuggestion={!detail.external&&!detail.folders?.length&&folders.length&&view!=='trash'?suggestionProps(detail):null}/></aside></>}
  {folderDialog&&<div className="dialog-backdrop"><form className="dialog" onSubmit={submitFolder}><h2>{folderDialog.mode==='create'?(folderDialog.parent?`'${folderDialog.parent.name}' 안에 새 폴더`:'새 폴더'):folderDialog.mode==='rename'?'폴더 이름 바꾸기':`'${folderDialog.folder.name}' 옮기기`}</h2>
    {folderDialog.mode==='move'?<div className="field"><span className="field-label">옮길 위치</span><Dropdown className="move-target" label="옮길 위치" value={moveTarget} onChange={setMoveTarget} options={[{value:'',label:'맨 위'},...moveTargets(folders,folderDialog.folder.id).map(f=>({value:f.id,label:f.path}))]}/></div>
      :<label>폴더 이름<input autoFocus value={folderName} onChange={e=>setFolderName(e.target.value)} maxLength={100} required/></label>}
    <div className="dialog-actions"><button type="button" onClick={()=>setFolderDialog(null)}>취소</button><button className="primary">{folderDialog.mode==='create'?'만들기':folderDialog.mode==='rename'?'바꾸기':'옮기기'}</button></div></form></div>}
  {importDialog&&<div className="dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setImportDialog(null)}}><div className={'dialog'+(importDialog==='catalog'?' wide':'')} role="dialog" aria-label={importDialog==='arxiv'?'arXiv에서 가져오기':'공용 논문 검색'}><div className="dialog-title"><h2>{importDialog==='arxiv'?'arXiv에서 가져오기':'공용 논문 검색'}</h2><button className="icon" aria-label="닫기" onClick={()=>setImportDialog(null)}><X/></button></div>
    {importDialog==='arxiv'?<form className="import-box" onSubmit={importArxiv}><label htmlFor="arxiv">arXiv ID 또는 주소</label><div><input id="arxiv" autoFocus value={arxiv} onChange={e=>setArxiv(e.target.value)} placeholder="예: 1706.03762" required/><button className="primary" disabled={busy}>{busy?'가져오는 중…':'가져오기'}</button></div></form>:<CatalogSearch api={api} json={json} navigate={navigate} onPlace={placeInFolder} onAdded={load}/>}</div></div>}
  </div>
}
