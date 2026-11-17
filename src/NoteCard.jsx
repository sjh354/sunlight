import React,{useLayoutEffect,useRef,useState} from 'react';
import {ChevronUp,Trash2} from 'lucide-react';
import useOutsideClose from './useOutsideClose.js';

export const HIGHLIGHT_COLORS=['yellow','green','blue','pink','purple'];
export const HIGHLIGHT_NAMES={yellow:'노랑',green:'초록',blue:'파랑',pink:'분홍',purple:'보라'};

function ColorPicker({color,onChange}){
  const [open,setOpen]=useState(false),box=useOutsideClose(open,()=>setOpen(false));
  return <div className="color-picker" ref={box} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}}>
    <button className={`color-dot ${color}`} aria-label={`하이라이트 색상: ${HIGHLIGHT_NAMES[color]||color}`} aria-expanded={open} onClick={()=>setOpen(!open)}/>
    {open&&<div className="color-menu" role="menu">{HIGHLIGHT_COLORS.map(c=><button key={c} role="menuitemradio" aria-checked={c===color} aria-label={HIGHLIGHT_NAMES[c]} className={`color-dot ${c}`} onClick={()=>{setOpen(false);if(c!==color)onChange(c)}}/>)}</div>}
  </div>;
}

// 길면 몇 줄만 보여주고 흐리게 처리한다. 흐린 부분을 누르면 펼치고, 접기로 되돌린다.
function ClampedQuote({text}){
  const box=useRef(),[long,setLong]=useState(false),[expanded,setExpanded]=useState(false);
  useLayoutEffect(()=>{const el=box.current;if(el&&!expanded)setLong(el.scrollHeight>el.clientHeight+1)},[text,expanded]);
  return <div className={'note-quote'+(long&&!expanded?' clamped':'')}>
    <blockquote ref={box} className={expanded?'expanded':''}>{text}</blockquote>
    {long&&!expanded&&<button className="note-expand" aria-label="원문 펼치기" onClick={e=>{e.stopPropagation();setExpanded(true)}}/>}
    {expanded&&<button className="note-collapse" onClick={e=>{e.stopPropagation();setExpanded(false)}}><ChevronUp size={13}/> 접기</button>}
  </div>;
}

// 하이라이트와 주석이 함께 쓰는 카드. 카드를 누르면 원문 위치로 이동한다.
export default function NoteCard({page,text,body,color,onOpen,onColor,onDelete,kind,pending=false}){
  return <article className={'note-card'+(color?' '+color:'')} role="button" tabIndex="0" aria-label={`${kind} · 페이지 ${page}로 이동`}
    onClick={e=>{if(!e.target.closest('button'))onOpen()}} onKeyDown={e=>{if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();onOpen()}}}>
    <header><span className="note-page">p. {page}</span>{onColor&&!pending&&<ColorPicker color={color} onChange={onColor}/>}<button className="note-delete" disabled={pending} aria-label={`${kind} 삭제`} title="삭제" onClick={onDelete}><Trash2 size={14}/></button></header>
    <ClampedQuote text={text}/>
    {body&&<p className="note-body">{body}</p>}
  </article>;
}
