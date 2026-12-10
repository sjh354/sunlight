import React from 'react';
import {Check,Folder,X} from 'lucide-react';

export function FolderPath({parts,children}){
  return <span className="folder-path">{parts.map((name,i)=><React.Fragment key={i}>{i>0&&<span className="folder-path-sep">/</span>}<span className="folder-path-part">{name}</span></React.Fragment>)}{children}</span>;
}

export default function FolderSuggestion({paper,parts,busy,onAccept,onDismiss,onRequest}){
  const path=parts?.join(' / ');
  if(paper.folderSuggestion&&path)return <span className="folder-suggestion" title={[path,paper.folderSuggestion.reason].filter(Boolean).join('\n')}>
    <Folder size={12}/><FolderPath parts={parts}><span className="folder-path-sep">?</span></FolderPath>
    <button type="button" aria-label={`${paper.title} ${path} 폴더에 넣기`} onClick={e=>{e.stopPropagation();onAccept(paper,paper.folderSuggestion.folderId)}}><Check/></button>
    <button type="button" aria-label={`${paper.title} 폴더 제안 거절`} onClick={e=>{e.stopPropagation();onDismiss(paper)}}><X/></button>
  </span>;
  return <span className="folder-empty">—<button type="button" className="suggest-again" disabled={busy} title="크레딧을 사용해 이 논문의 폴더 제안을 받습니다" onClick={e=>{e.stopPropagation();onRequest(paper)}}>{busy?'제안 받는 중…':'제안 받기'}</button></span>;
}
