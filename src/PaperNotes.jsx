import React,{useEffect,useState} from 'react';
import {StarRating,TagInput} from './fields.jsx';

// 리더 왼쪽 노트 패널. 별점·태그는 바로 저장하고 노트는 포커스를 옮기면 저장한다.
export default function PaperNotes({paper,api,json,onChange,onError}){
  const [note,setNote]=useState(paper.note||''),[status,setStatus]=useState(''),[org,setOrg]=useState(null);
  useEffect(()=>{api(`/api/papers/${paper.id}/organization`).then(setOrg).catch(e=>onError(e.message))},[paper.id]);
  async function patch(data){try{onChange(await api(`/api/papers/${paper.id}`,json('PATCH',data)))}catch(e){onError(e.message)}}
  async function saveTags(tags){const old=org;setOrg({...org,tags});try{setOrg(await api(`/api/papers/${paper.id}/organization`,json('PUT',{...org,tags})))}catch(e){setOrg(old);onError(e.message)}}
  async function saveNote(){if(note===(paper.note||''))return;setStatus('저장 중…');try{onChange(await api(`/api/papers/${paper.id}`,json('PATCH',{note})));setStatus('저장됨')}catch(e){setStatus('');onError(e.message)}}
  return <div className="paper-notes">
    <div className="field"><span className="field-label">별점</span><StarRating value={paper.rating||0} onChange={rating=>patch({rating})}/></div>
    <div className="field"><span className="field-label">태그</span>{org?<TagInput tags={org.tags} onChange={saveTags}/>:<p className="muted">불러오는 중…</p>}</div>
    <label className="field grow"><span className="field-label">노트{status&&<small className="muted">{status}</small>}</span>
      <textarea className="note-editor" value={note} maxLength={10000} placeholder="이 논문에 대한 생각, 요점, 이어서 읽을 논문 등을 적어 두세요." onChange={e=>{setNote(e.target.value);setStatus('')}} onBlur={saveNote}/></label>
  </div>;
}
