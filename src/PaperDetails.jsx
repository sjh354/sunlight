import React,{useState} from 'react';
import {Link} from 'react-router-dom';
import {BookOpen,ExternalLink,X,ChevronDown,Share2} from 'lucide-react';
import {Dropdown,StarRating,TagInput} from './fields.jsx';
import {folderTree} from './folders.js';
import WorkMetadata from './WorkMetadata.jsx';
import FolderSuggestion from './FolderSuggestion.jsx';

const pick=p=>({title:p.title,rating:p.rating||0,note:p.note||'',tags:p.tags||[],folders:p.folders||[]});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

// 논문 정보 패널(라이브러리와 리더가 함께 씀). 항상 편집 가능하며 바뀐 내용이 있을 때만 저장 버튼을 보인다.
// inReader: 리더 안에서는 이미 논문을 보고 있으므로 `논문 보기`·PDF 가져오기 안내를 숨긴다.
// 공용 논문(arXiv에서 가져온 PDF)만 공유 링크를 만든다. 링크는 공용 판본을 가리킬 뿐이라 내 필기·메모·대화는 담기지 않는다.
function ShareLink({versionId,onError}){
  const [copied,setCopied]=useState(false),url=`${location.origin}/shared/${versionId}`;
  async function copy(){try{await navigator.clipboard.writeText(url);setCopied(true);setTimeout(()=>setCopied(false),2000)}catch{onError(`링크를 복사하지 못했습니다. 직접 복사해 주세요: ${url}`)}}
  return <div className="share-link"><button className="secondary" onClick={copy}><Share2 size={15}/>{copied?'링크를 복사했습니다':'공유 링크 복사'}</button><p className="muted field-hint">PDF와 AI 요약·키워드만 공유합니다. 내 필기·하이라이트·메모·대화는 포함되지 않습니다.</p></div>;
}

export default function PaperDetails({paper,folders,busy,api,json,onSaved,onClose,onAddReading,onToggleReading,onImport,onError,inReader=false,folderSuggestion=null}){
  const [draft,setDraft]=useState(()=>paper.external?null:pick(paper)),[saving,setSaving]=useState(false),[options,setOptions]=useState(false);
  const set=data=>setDraft(d=>({...d,...data})),dirty=draft&&!same(draft,pick(paper));
  async function save(){if(!draft.title.trim())return onError('제목을 입력하세요.');setSaving(true);try{await api(`/api/papers/${paper.id}`,json('PATCH',{title:draft.title.trim(),note:draft.note,rating:draft.rating}));await api(`/api/papers/${paper.id}/organization`,json('PUT',{folders:draft.folders,tags:draft.tags}));await onSaved({...draft,title:draft.title.trim()})}catch(e){onError(e.message)}finally{setSaving(false)}}
  const close=<button className="icon details-close" aria-label="정보 닫기" onClick={onClose}><X/></button>;
  if(paper.external)return <div className="paper-details"><header><h3>논문 정보</h3>{close}</header><p className="details-title">{paper.title}</p>
    <dl className="details-meta"><dt>피인용</dt><dd>{paper.citation_count?.toLocaleString()??'—'}</dd></dl>
    <WorkMetadata api={api} url={`/api/works/${paper.id}/metadata`}/>
    <a className="text-link" href={paper.openalex_id} target="_blank" rel="noopener noreferrer">OpenAlex에서 보기<ExternalLink/></a>
    <div className="details-actions"><div className="reading-split"><button className="secondary" disabled={busy} onClick={()=>onAddReading(paper)}>읽을 목록에 추가</button><button className="secondary" aria-label="추가 옵션" aria-expanded={options} disabled={busy} onClick={()=>setOptions(!options)}><ChevronDown size={15}/></button></div>{options&&<button className="secondary" disabled={busy||!paper.arxiv_id} onClick={()=>onImport(paper)}>{busy&&<span className="spinner"/>}바로 읽기</button>}</div></div>;
  return <div className="paper-details"><header><h3>논문 정보</h3>{close}</header>
    <textarea className="details-title-input" aria-label="제목" rows={2} value={draft.title} maxLength={500} onChange={e=>set({title:e.target.value})}/>
    {inReader?null:paper.has_pdf?<Link className="primary open-paper" to={`/paper/${paper.id}`}><BookOpen size={15}/>논문 보기</Link>
      :<div className="details-missing"><p className="muted">PDF가 아직 없습니다.</p>{paper.arxiv_id?<button className="primary" disabled={busy} onClick={()=>onImport(paper)}>{busy&&<span className="spinner"/>}arXiv에서 PDF 가져오기</button>:<p className="muted">같은 논문으로 확인되는 PDF를 업로드하면 이 항목에 연결됩니다.</p>}</div>}
    <button className="secondary" disabled={busy} onClick={()=>onToggleReading(paper)}>{paper.in_reading_list?'읽기 목록에서 제거':'읽을 목록에 추가'}</button>
    {paper.origin==='arxiv'&&paper.shared_version_id&&<ShareLink versionId={paper.shared_version_id} onError={onError}/>}<div className="field"><span className="field-label">별점</span><StarRating value={draft.rating} onChange={rating=>set({rating})}/></div>
    <div className="field"><span className="field-label">태그</span><TagInput tags={draft.tags} onChange={tags=>set({tags})}/></div>
    <div className="field"><span className="field-label">폴더</span>{folders.length?<Dropdown className="folder-select" label="폴더" value={draft.folders[0]||''} onChange={id=>set({folders:id?[id]:[]})} options={[{value:'',label:'없음'},...folderTree(folders).map(f=>({value:f.id,label:f.path,short:f.name}))]}/>:<p className="muted field-hint">아직 폴더가 없습니다. 왼쪽 목록의 폴더 + 버튼으로 만들 수 있습니다.</p>}
      {/* 폴더 제안: 받기는 아래 폴더 칸을 그 폴더로 바꾸고 저장은 다른 항목처럼 `저장`으로 한다. */}
      {folderSuggestion&&!draft.folders.length&&<div className="field-hint panel-suggestion"><FolderSuggestion {...folderSuggestion} onAccept={(_,id)=>set({folders:[id]})}/></div>}</div>
    <label className="field"><span className="field-label">노트</span><textarea className="note-editor" value={draft.note} maxLength={10000} placeholder="노트를 적어 두세요." onChange={e=>set({note:e.target.value})}/></label>
    {paper.webCapture?<><div className="field"><span className="field-label">원본 주소</span><a href={paper.webCapture.url} target="_blank" rel="noopener noreferrer">{paper.webCapture.url}</a></div>
      <dl className="details-meta">{paper.webCapture.siteName&&<><dt>사이트</dt><dd>{paper.webCapture.siteName}</dd></>}{paper.webCapture.capturedAt&&<><dt>캡처 시각</dt><dd>{new Date(paper.webCapture.capturedAt).toLocaleString()}</dd></>}</dl></>:<WorkMetadata api={api} url={`/api/papers/${paper.id}/metadata`} tags={draft.tags} onTags={tags=>set({tags})}/>}
    <dl className="details-meta"><dt>추가한 날</dt><dd>{paper.created_at?.slice(0,10)}</dd>{paper.last_opened_at&&<><dt>마지막 접근</dt><dd>{paper.last_opened_at.slice(0,10)}</dd></>}</dl>
    {dirty&&<div className="details-save"><button className="secondary" onClick={()=>setDraft(pick(paper))}>되돌리기</button><button className="primary" disabled={saving} onClick={save}>{saving?'저장 중…':'저장'}</button></div>}
  </div>;
}
