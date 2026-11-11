import React,{useRef,useState} from 'react';

// Drag handle between panels. edge='right' resizes the panel on its left, edge='left' the panel on its right.
// Releasing below the collapse point calls onCollapse; the panel is dimmed while that would happen.
export default function ResizeHandle({edge,width,min,max,onWidth,onCollapse,label}){
 const start=useRef(null),[closing,setClosing]=useState(false),sign=edge==='right'?1:-1;
 const clamp=w=>Math.max(min,Math.min(max,w));
 // A collapsed panel reopens at the width it had before the drag.
 function end(){if(closing){if(start.current.width>=min)onWidth(start.current.width);onCollapse?.()}start.current=null;setClosing(false)}
 return <div className="resize-gutter"><div className={'resize-handle '+edge+(closing?' closing':'')} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(width)} aria-valuemin={min} aria-valuemax={max} tabIndex="0"
  onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);start.current={x:e.clientX,width}}}
  onPointerMove={e=>{if(!start.current)return;const raw=start.current.width+sign*(e.clientX-start.current.x),shut=Boolean(onCollapse)&&raw<min*.6;setClosing(shut);if(!shut)onWidth(clamp(raw))}}
  onPointerUp={end} onPointerCancel={()=>{start.current=null;setClosing(false)}}
  onKeyDown={e=>{const step={ArrowLeft:-16,ArrowRight:16}[e.key];if(step){e.preventDefault();onWidth(clamp(width+sign*step))}}}/></div>;
}
