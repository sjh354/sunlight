import React,{useRef} from 'react';

// 즐겨 쓰는 펜(최대 3개). 필기 중 툴바에 두고, 누르면 그 도구·색·굵기로 바꾼다.
// 지우기: 마우스는 오른쪽 클릭, 펜·터치는 길게 누르기(0.6초). 길게 누른 뒤의 클릭은 바꾸기로 처리하지 않는다.
export const FAVORITE_LIMIT=3;
export const samePen=(a,b)=>a.tool===b.tool&&a.color===b.color&&a.width===b.width;

export default function FavoritePens({pens,current,onPick,onRemove}){
  const hold=useRef(null);
  const release=()=>clearTimeout(hold.current?.timer);
  return <div className="favorite-pens" role="group" aria-label="즐겨 쓰는 펜">{pens.map((pen,i)=>{
    const marker=pen.tool==='highlighter';
    return <button key={`${pen.tool}${pen.color}${pen.width}`} className={'favorite-pen'+(current&&samePen(pen,current)?' selected':'')} aria-pressed={Boolean(current&&samePen(pen,current))}
      aria-label={`즐겨 쓰는 ${marker?'형광펜':'펜'} ${i+1}, 굵기 ${pen.width}`} title="누르면 이 펜으로 바꿉니다. 오른쪽 클릭하거나 길게 누르면 지웁니다."
      onPointerDown={e=>{release();hold.current={type:e.pointerType,timer:e.pointerType==='mouse'?0:setTimeout(()=>{hold.current.removed=true;onRemove(i)},600)}}}
      onPointerUp={release} onPointerLeave={release} onPointerCancel={release}
      onContextMenu={e=>{e.preventDefault();if(hold.current?.type==='mouse')onRemove(i)}}
      onClick={()=>{if(hold.current?.removed){hold.current=null;return}onPick(pen)}}>
      <span className={'favorite-swatch'+(marker?' marker':'')} style={{background:pen.color,height:marker?10:Math.max(3,Math.min(10,pen.width*1.5))}}/>
    </button>})}</div>;
}
