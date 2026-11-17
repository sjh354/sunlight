import React,{useEffect,useRef,useState} from 'react';
import {pagePoint} from './pdfCoordinates.js';

function distance(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)}
function crosses(a,b,c,d){const side=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);const x=side(a,b,c),y=side(a,b,d),z=side(c,d,a),w=side(c,d,b);return x*y<0&&z*w<0}
function hits(a,b,c,d,r){return crosses(a,b,c,d)||Math.min(distance(a,c,d),distance(b,c,d),distance(c,a,b),distance(d,a,b))<=r}
// 펜의 지우개 끝(buttons 32, Wacom 등)이나 옆 버튼(buttons 2, 갤럭시 S펜)을 누른 채 쓰는 획은 지우개로 처리한다.
const penEraser=e=>e.pointerType==='pen'&&Boolean(e.buttons&34||e.button===2||e.button===5);
// 그은 채 HOLD_MS 동안 HOLD_SLOP(화면 px) 안에 멈추면 시작점부터 직선으로 바꾼다.
const HOLD_MS=500,HOLD_SLOP=4;
// 도구별 마우스 커서: Lucide 아이콘 모양에 흰 테두리를 두르고, 펜·형광펜은 현재 색으로 채운다. 숫자는 아이콘 끝(hotspot) 좌표.
const CURSORS={pen:[[['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',1]],4,24],
  highlighter:[[['M9 11 3 17v3h9l3-3z',1],['m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4',0]],5,22],
  erase:[[['M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21',0],['m5.082 11.09 8.828 8.828',0]],8,20]};
function inkCursor(mode,color){const [paths,x,y]=CURSORS[mode]||CURSORS.pen,draw=(stroke,width,fill)=>paths.map(([d,filled])=>`<path d="${d}" fill="${filled&&fill?fill:'none'}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="-2 -2 28 28">${draw('#fff',4.5)}${draw('#1f2937',1.6,mode==='erase'?'':color)}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, crosshair`}

export default function PdfInk({page,strokes,mode,style,onSave,onErase}){
  const [draft,setDraft]=useState(null),[cursor,setCursor]=useState(null),active=useRef(null),draftPath=useRef(null),frame=useRef(0),svg=useRef(null);
  useEffect(()=>()=>{if(frame.current)cancelAnimationFrame(frame.current)},[]);
  const point=e=>{const {x,y}=pagePoint(e.currentTarget,e.clientX,e.clientY),p=[x,y];if(e.pointerType==='pen'&&e.pressure>0)p.push(Math.min(1,e.pressure));return p};
  const path=points=>points.map(([x,y],i)=>`${i?'L':'M'}${x*1000} ${y*1000}`).join(' ')+(points.length===1?' l .01 .01':'');
  function erase(from,to,el){const rect=el.getBoundingClientRect(),px=p=>({x:p[0]*rect.width,y:p[1]*rect.height}),a=px(from),b=px(to);for(const stroke of strokes){if(stroke.page!==page)continue;const pts=stroke.points.map(px),radius=10+(stroke.width||3)*rect.width/2000;for(let i=0;i<pts.length;i++){if(hits(a,b,pts[Math.max(0,i-1)],pts[i],radius)){onErase(stroke.id);break}}}}
  function down(e){
    if(e.pointerType==='touch'||e.target.closest?.('button'))return;
    const eraser=penEraser(e);if(e.button!==0&&!eraser)return;
    const strokeMode=eraser?'erase':mode,points=[point(e)];active.current={id:e.pointerId,points,mode:strokeMode,style,start:{x:e.clientX,y:e.clientY}};if(strokeMode==='erase')erase(points[0],points[0],e.currentTarget);else{setDraft({points:[...points],style});hold(e)}e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();
  }
  function redraw(){if(!frame.current)frame.current=requestAnimationFrame(()=>{frame.current=0;if(active.current&&draftPath.current)draftPath.current.setAttribute('d',path(active.current.points))})}
  function hold(e){const s=active.current;s.anchor={x:e.clientX,y:e.clientY};clearTimeout(s.timer);s.timer=setTimeout(()=>{if(active.current!==s||s.points.length<2||Math.hypot(s.anchor.x-s.start.x,s.anchor.y-s.start.y)<HOLD_SLOP*3)return;s.straight=true;s.points=[s.points[0],s.points.at(-1)];redraw()},HOLD_MS)}
  function move(e){
    const own=active.current?.id===e.pointerId;
    if(mode==='erase'||(own?active.current.mode==='erase':penEraser(e))){const r=e.currentTarget.getBoundingClientRect();setCursor({x:(e.clientX-r.left)/r.width*1000,y:(e.clientY-r.top)/r.height*1000,rx:10000/r.width,ry:10000/r.height})}else setCursor(null);
    if(!own)return;
    const events=e.getCoalescedEvents?.();
    for(const event of events?.length?events:[e]){const {x,y}=pagePoint(e.currentTarget,event.clientX,event.clientY),p=[x,y];if(event.pointerType==='pen'&&event.pressure>0)p.push(Math.min(1,event.pressure));if(active.current.mode==='erase')erase(active.current.points.at(-1),p,e.currentTarget);if(active.current.straight)active.current.points[1]=p;else active.current.points.push(p)}
    const s=active.current;if(s.mode==='erase')return;redraw();if(!s.straight&&Math.hypot(e.clientX-s.anchor.x,e.clientY-s.anchor.y)>HOLD_SLOP)hold(e);
  }
  function end(e){if(active.current?.id!==e.pointerId)return;const stroke=active.current;active.current=null;clearTimeout(stroke.timer);if(frame.current)cancelAnimationFrame(frame.current);frame.current=0;setDraft(null);if(stroke.mode!=='erase')onSave(page,stroke.points,stroke.style)}
  function leave(){setCursor(null)}
  useEffect(()=>{const el=svg.current?.parentElement;if(!el||!mode)return;el.style.setProperty('--ink-cursor',inkCursor(mode,style.color));el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('pointerup',end);el.addEventListener('pointercancel',end);el.addEventListener('pointerleave',leave);return()=>{el.removeEventListener('pointerdown',down);el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',end);el.removeEventListener('pointercancel',end);el.removeEventListener('pointerleave',leave);el.style.removeProperty('--ink-cursor')}},[mode,style,strokes,onSave,onErase]);
  const line=(points,style,ref)=> <path ref={ref} className="ink-line" d={path(points)} stroke={style.color||'#17365d'} strokeWidth={style.width||3} opacity={style.tool==='highlighter'?.32:1}/>;
  return <svg ref={svg} className={'pdf-ink'+(mode?' editing':'')} viewBox="0 0 1000 1000" preserveAspectRatio="none">
    {strokes.filter(s=>s.page===page).map(s=><g key={s.id}>{line(s.points,s)}</g>)}
    {draft&&line(draft.points,draft.style,draftPath)}
    {cursor&&<ellipse cx={cursor.x} cy={cursor.y} rx={cursor.rx} ry={cursor.ry} fill="#64748b55" stroke="#64748b" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
  </svg>;
}
