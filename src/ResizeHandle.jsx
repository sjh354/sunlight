import React,{useRef} from 'react';

// Drag handle between panels. edge='right' resizes the panel on its left, edge='left' the panel on its right.
// Dragging below the collapse point calls onCollapse right away; dragging back out widens the panel again.
export default function ResizeHandle({edge,width,min,max,onWidth,onCollapse,label}){
 const start=useRef(null),shut=useRef(false),sign=edge==='right'?1:-1;
 const clamp=w=>Math.max(min,Math.min(max,w));
 return <div className="resize-gutter"><div className={'resize-handle '+edge} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(width)} aria-valuemin={min} aria-valuemax={max} tabIndex="0"
  onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);start.current={x:e.clientX,width};shut.current=false}}
  onPointerMove={e=>{if(!start.current)return;const raw=start.current.width+sign*(e.clientX-start.current.x);
   // A collapsed panel reopens at the width it had before the drag.
   if(onCollapse&&raw<min*.6){if(!shut.current){shut.current=true;if(start.current.width>=min)onWidth(start.current.width);onCollapse()}}
   else{shut.current=false;onWidth(clamp(raw))}}}
  onPointerUp={()=>{start.current=null}} onPointerCancel={()=>{start.current=null}}
  onKeyDown={e=>{const step={ArrowLeft:-16,ArrowRight:16}[e.key];if(step){e.preventDefault();onWidth(clamp(width+sign*step))}}}/></div>;
}
