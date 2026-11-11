import {useEffect,useLayoutEffect,useRef} from 'react';

// Keep the same PDF point beneath the fingers after React resizes the pages.
export function usePdfTouchZoom(scroller,scale,setScale,setAutoScale,enabled){
  const current=useRef(scale),anchor=useRef(null),gesture=useRef(null),lastTap=useRef(null);
  current.current=scale;
  useLayoutEffect(()=>{
    const a=anchor.current,node=scroller.current;if(!a||!node)return;
    const slot=document.getElementById(a.id);if(slot){const box=slot.getBoundingClientRect();node.scrollLeft+=box.left+a.x*box.width-a.clientX;node.scrollTop+=box.top+a.y*box.height-a.clientY}anchor.current=null;
  },[scale,scroller]);
  useEffect(()=>{
    const node=scroller.current;if(!node||!enabled)return;
    function setZoom(value,x,y){
      const slot=[...node.querySelectorAll('.page-slot')].find(el=>{const r=el.getBoundingClientRect();return y>=r.top&&y<=r.bottom})||node.querySelector('.page-slot');
      if(!slot)return;const box=slot.getBoundingClientRect();anchor.current={id:slot.id,x:(x-box.left)/box.width,y:(y-box.top)/box.height,clientX:x,clientY:y};
      setAutoScale(false);setScale(Math.max(.15,Math.min(2,value)));
    }
    const midpoint=t=>({x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2});
    const distance=t=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
    function start(e){if(e.touches.length===2){gesture.current={distance:distance(e.touches),scale:current.current,pinch:true};lastTap.current=null;window.getSelection()?.removeAllRanges()}else if(e.touches.length===1){gesture.current={x:e.touches[0].clientX,y:e.touches[0].clientY,time:Date.now(),pinch:false}}}
    function move(e){const g=gesture.current;if(!g)return;if(e.touches.length===2&&g.pinch){e.preventDefault();const p=midpoint(e.touches);setZoom(g.scale*distance(e.touches)/g.distance,p.x,p.y)}else if(e.touches.length===1&&Math.hypot(e.touches[0].clientX-g.x,e.touches[0].clientY-g.y)>12)g.moved=true}
    function end(e){const g=gesture.current;if(!g||e.touches.length)return;gesture.current=null;if(g.pinch||g.moved||Date.now()-g.time>300||!e.changedTouches.length)return;const t=e.changedTouches[0],prev=lastTap.current;lastTap.current={x:t.clientX,y:t.clientY,time:Date.now()};if(prev&&Date.now()-prev.time<320&&Math.hypot(prev.x-t.clientX,prev.y-t.clientY)<30){e.preventDefault();lastTap.current=null;const previous=node.dataset.doubleTapScale;if(previous){delete node.dataset.doubleTapScale;setZoom(Number(previous),t.clientX,t.clientY)}else{node.dataset.doubleTapScale=String(current.current);setZoom(Math.min(2,current.current*1.8),t.clientX,t.clientY)}}}
    node.addEventListener('touchstart',start,{passive:true});node.addEventListener('touchmove',move,{passive:false});node.addEventListener('touchend',end,{passive:false});node.addEventListener('touchcancel',end);
    return()=>{node.removeEventListener('touchstart',start);node.removeEventListener('touchmove',move);node.removeEventListener('touchend',end);node.removeEventListener('touchcancel',end)};
  },[scroller,setScale,setAutoScale,enabled]);
}
