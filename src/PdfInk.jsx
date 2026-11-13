import React,{useRef,useState} from 'react';

export default function PdfInk({page,strokes,mode,onSave,onErase}){
  const [draft,setDraft]=useState(null),active=useRef(null),fingers=useRef(new Map());
  const point=e=>{const r=e.currentTarget.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))]};
  const path=points=>points.map(([x,y],i)=>`${i?'L':'M'}${x*1000} ${y*1000}`).join(' ')+(points.length===1?' l .01 .01':'');
  function down(e){
    if(e.pointerType==='touch'){
      fingers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});e.currentTarget.setPointerCapture(e.pointerId);return;
    }
    if(e.button!==0)return;
    if(mode==='erase'){const id=e.target.dataset.stroke;if(id)onErase(id);return}
    const points=[point(e)];active.current={id:e.pointerId,points};setDraft(points);e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();
  }
  function move(e){
    if(fingers.current.has(e.pointerId)){const previous=fingers.current.get(e.pointerId);if(fingers.current.size===1&&!active.current){const scroll=e.currentTarget.closest('.pdf-scroll');scroll.scrollTop+=previous.y-e.clientY;scroll.scrollLeft+=previous.x-e.clientX}fingers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});return}
    if(active.current?.id!==e.pointerId)return;
    const events=e.nativeEvent.getCoalescedEvents?.();
    for(const event of events?.length?events:[e.nativeEvent]){const r=e.currentTarget.getBoundingClientRect();active.current.points.push([Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))])}
    setDraft([...active.current.points]);
  }
  function end(e){fingers.current.delete(e.pointerId);if(active.current?.id!==e.pointerId)return;const points=active.current.points;active.current=null;setDraft(null);onSave(page,points)}
  return <svg className={'pdf-ink'+(mode?' editing':'')} viewBox="0 0 1000 1000" preserveAspectRatio="none" onPointerDown={mode?down:undefined} onPointerMove={mode?move:undefined} onPointerUp={mode?end:undefined} onPointerCancel={mode?end:undefined}>
    {strokes.filter(s=>s.page===page).map(s=><g key={s.id}><path className="ink-line" d={path(s.points)}/>{mode==='erase'&&<path data-stroke={s.id} className="ink-hit" d={path(s.points)}/>}</g>)}
    {draft&&<path className="ink-line" d={path(draft)}/>}
  </svg>;
}
