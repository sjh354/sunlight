import React from 'react';
import {Check,Folder,X} from 'lucide-react';

// 폴더 없는 논문의 폴더 칸(planning/auto-organize.md). 제안이 있으면 점선 칩과 받기·거절, 없으면 "—"와 포인터를 올렸을 때 보이는 `제안 받기`.
// parts는 제안된 폴더의 경로(맨 위부터 폴더 이름들)이고, 폴더가 지워졌거나 제안이 없으면 비어 있다.
// 경로는 FolderPath로 보이고, 전체 경로와 이유는 도움말로 보인다.
// 폴더 경로(맨 위부터 폴더 이름들). 칸이 좁으면 폴더 이름들이 길이에 비례해 함께 줄어 상위와 하위가 모두 보인다. 표의 폴더 칩과 제안 칩이 함께 쓴다.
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
