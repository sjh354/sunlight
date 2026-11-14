import React,{useEffect,useRef,useState} from 'react';
import {pagePoint} from './pdfCoordinates.js';

function distance(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)}
function crosses(a,b,c,d){const side=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);const x=side(a,b,c),y=side(a,b,d),z=side(c,d,a),w=side(c,d,b);return x*y<0&&z*w<0}
function hits(a,b,c,d,r){return crosses(a,b,c,d)||Math.min(distance(a,c,d),distance(b,c,d),distance(c,a,b),distance(d,a,b))<=r}

export default function PdfInk({page,strokes,mode,style,onSave,onErase}){
  const [draft,setDraft]=useState(null),[cursor,setCursor]=useState(null),active=useRef(null),draftPath=useRef(null),frame=useRef(0),svg=useRef(null);
  useEffect(()=>()=>{if(frame.current)cancelAnimationFrame(frame.current)},[]);
  const point=e=>{const {x,y}=pagePoint(e.currentTarget,e.clientX,e.clientY),p=[x,y];if(e.pointerType==='pen'&&e.pressure>0)p.push(Math.min(1,e.pressure));return p};
  const path=points=>points.map(([x,y],i)=>`${i?'L':'M'}${x*1000} ${y*1000}`).join(' ')+(points.length===1?' l .01 .01':'');
  function erase(from,to,el){const rect=el.getBoundingClientRect(),px=p=>({x:p[0]*rect.width,y:p[1]*rect.height}),a=px(from),b=px(to);for(const stroke of strokes){if(stroke.page!==page)continue;const pts=stroke.points.map(px),radius=10+(stroke.width||3)*rect.width/2000;for(let i=0;i<pts.length;i++){if(hits(a,b,pts[Math.max(0,i-1)],pts[i],radius)){onErase(stroke.id);break}}}}
  function down(e){
    if(e.pointerType==='touch'||e.target.closest?.('button'))return;
    if(e.button!==0)return;
    const points=[point(e)];active.current={id:e.pointerId,points,mode,style};if(mode==='erase')erase(points[0],points[0],e.currentTarget);else setDraft({points:[...points],style});e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();
  }
  function move(e){
    if(mode==='erase'){const r=e.currentTarget.getBoundingClientRect();setCursor({x:(e.clientX-r.left)/r.width*1000,y:(e.clientY-r.top)/r.height*1000,rx:10000/r.width,ry:10000/r.height})}
    if(active.current?.id!==e.pointerId)return;
    const events=e.getCoalescedEvents?.();
    for(const event of events?.length?events:[e]){const {x,y}=pagePoint(e.currentTarget,event.clientX,event.clientY),p=[x,y];if(event.pointerType==='pen'&&event.pressure>0)p.push(Math.min(1,event.pressure));if(active.current.mode==='erase')erase(active.current.points.at(-1),p,e.currentTarget);active.current.points.push(p)}
    if(active.current.mode!=='erase'&&!frame.current)frame.current=requestAnimationFrame(()=>{frame.current=0;if(active.current&&draftPath.current)draftPath.current.setAttribute('d',path(active.current.points))});
  }
  function end(e){if(active.current?.id!==e.pointerId)return;const stroke=active.current;active.current=null;if(frame.current)cancelAnimationFrame(frame.current);frame.current=0;setDraft(null);if(stroke.mode!=='erase')onSave(page,stroke.points,stroke.style)}
  function leave(){setCursor(null)}
  useEffect(()=>{const el=svg.current?.parentElement;if(!el||!mode)return;el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('pointerup',end);el.addEventListener('pointercancel',end);el.addEventListener('pointerleave',leave);return()=>{el.removeEventListener('pointerdown',down);el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',end);el.removeEventListener('pointercancel',end);el.removeEventListener('pointerleave',leave)}},[mode,style,strokes,onSave,onErase]);
  const line=(points,style,ref)=> <path ref={ref} className="ink-line" d={path(points)} stroke={style.color||'#17365d'} strokeWidth={style.width||3} opacity={style.tool==='highlighter'?.32:1}/>;
  return <svg ref={svg} className={'pdf-ink'+(mode?' editing':'')} viewBox="0 0 1000 1000" preserveAspectRatio="none">
    {strokes.filter(s=>s.page===page).map(s=><g key={s.id}>{line(s.points,s)}</g>)}
    {draft&&line(draft.points,draft.style,draftPath)}
    {mode==='erase'&&cursor&&<ellipse cx={cursor.x} cy={cursor.y} rx={cursor.rx} ry={cursor.ry} fill="#64748b55" stroke="#64748b" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
  </svg>;
}
