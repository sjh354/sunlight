import React from 'react';
import {Check,Folder,X} from 'lucide-react';

// 폴더 없는 논문의 폴더 칸(planning/auto-organize.md). 제안이 있으면 점선 칩과 받기·거절, 없으면 "—"와 포인터를 올렸을 때 보이는 `제안 받기`.
// path는 제안된 폴더의 경로이고, 폴더가 지워졌거나 제안이 없으면 비어 있다.
export default function FolderSuggestion({paper,path,busy,onAccept,onDismiss,onRequest}){
  if(paper.folderSuggestion&&path)return <span className="folder-suggestion" title={paper.folderSuggestion.reason||undefined}>
    <Folder size={12}/><span className="folder-suggestion-name">{path}?</span>
    <button type="button" aria-label={`${paper.title} ${path} 폴더에 넣기`} onClick={e=>{e.stopPropagation();onAccept(paper,paper.folderSuggestion.folderId)}}><Check/></button>
    <button type="button" aria-label={`${paper.title} 폴더 제안 거절`} onClick={e=>{e.stopPropagation();onDismiss(paper)}}><X/></button>
  </span>;
  return <span className="folder-empty">—<button type="button" className="suggest-again" disabled={busy} title="크레딧을 사용해 이 논문의 폴더 제안을 받습니다" onClick={e=>{e.stopPropagation();onRequest(paper)}}>{busy?'제안 받는 중…':'제안 받기'}</button></span>;
}
