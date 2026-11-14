import {useEffect,useLayoutEffect,useRef} from 'react';

// Pinch previews transform whole pages together; expensive PDF renders happen on release.
export function usePdfTouchZoom(scroller,scale,setScale,setAutoScale,enabled,autoScale=false){
  const current=useRef(scale),auto=useRef(autoScale),anchor=useRef(null),gesture=useRef(null),lastTap=useRef(null),zoomBack=useRef(null),preview=useRef([]);
  current.current=scale;auto.current=autoScale;
  function clearPreview(){for(const {el} of preview.current){el.style.transform='';el.style.transformOrigin='';el.style.willChange=''}preview.current=[]}
  useLayoutEffect(()=>{
    const a=anchor.current,node=scroller.current;if(!a||!node)return;
    clearPreview();
    const slot=document.getElementById(a.id);if(slot){const box=slot.getBoundingClientRect();node.scrollLeft+=box.left+a.x*box.width-a.clientX;node.scrollTop+=box.top+a.y*box.height-a.clientY}anchor.current=null;
  },[scale,scroller]);
  useEffect(()=>{
    const node=scroller.current;if(!node||!enabled)return;let pen=null,momentum=0;
    function stopMomentum(){if(momentum)cancelAnimationFrame(momentum);momentum=0}
    function pointerDown(e){if(e.pointerType==='pen'){pen=e.pointerId;stopMomentum();if(gesture.current?.pinch)clearPreview();gesture.current=null}}
    function pointerUp(e){if(e.pointerType==='pen'&&e.pointerId===pen)pen=null}
    function coast(vx,vy){let last=performance.now();function tick(now){const dt=Math.min(32,now-last);last=now;const x=node.scrollLeft,y=node.scrollTop;node.scrollLeft+=vx*dt;node.scrollTop+=vy*dt;const decay=Math.exp(-dt/260);vx*=decay;vy*=decay;if((Math.abs(vx)>.015||Math.abs(vy)>.015)&&(node.scrollLeft!==x||node.scrollTop!==y))momentum=requestAnimationFrame(tick);else momentum=0}momentum=requestAnimationFrame(tick)}
    function anchorAt(x,y){
      const slot=[...node.querySelectorAll('.page-slot')].find(el=>{const r=el.getBoundingClientRect();return y>=r.top&&y<=r.bottom})||node.querySelector('.page-slot');
      if(!slot)return null;const box=slot.getBoundingClientRect();return {id:slot.id,x:(x-box.left)/box.width,y:(y-box.top)/box.height,clientX:x,clientY:y};
    }
    function setZoom(value,x,y){const next=Math.max(.15,Math.min(5,value));if(Math.abs(next-current.current)<.0001){anchor.current=null;return}anchor.current=anchorAt(x,y);if(!anchor.current)return;setAutoScale(false);setScale(next)}
    function restore(back,x,y){anchor.current=anchorAt(x,y);if(!anchor.current)return;if(back.scale)setScale(back.scale);setAutoScale(Boolean(back.auto))}
    const midpoint=t=>({x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2});
    const distance=t=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
    function start(e){stopMomentum();if(pen!==null)return;if(e.touches.length===2){const p=midpoint(e.touches),a=anchorAt(p.x,p.y);if(!a)return;preview.current=[...node.querySelectorAll('.page-slot')].map(el=>({el,box:el.getBoundingClientRect()}));gesture.current={distance:distance(e.touches),scale:current.current,pinch:true,start:p,point:p,anchor:a,next:current.current};lastTap.current=null;window.getSelection()?.removeAllRanges()}else if(e.touches.length===1&&!gesture.current?.pinch){gesture.current={x:e.touches[0].clientX,y:e.touches[0].clientY,lastX:e.touches[0].clientX,lastY:e.touches[0].clientY,lastTime:performance.now(),vx:0,vy:0,pan:Boolean(e.target.closest?.('.page')?.querySelector('.pdf-ink.editing'))&&!window.getSelection()?.toString().trim(),time:Date.now(),pinch:false}}}
    function move(e){const g=gesture.current;if(!g)return;if(e.touches.length===2&&g.pinch){e.preventDefault();const p=midpoint(e.touches),next=Math.max(.15,Math.min(5,g.scale*distance(e.touches)/g.distance)),ratio=next/g.scale;g.point=p;g.next=next;for(const {el,box} of preview.current){el.style.transformOrigin='0 0';el.style.willChange='transform';el.style.transform=`translate(${p.x-g.start.x+(g.start.x-box.left)*(1-ratio)}px, ${p.y-g.start.y+(g.start.y-box.top)*(1-ratio)}px) scale(${ratio})`}}else if(e.touches.length===1&&!g.pinch){const t=e.touches[0],dx=g.lastX-t.clientX,dy=g.lastY-t.clientY,now=performance.now(),dt=Math.max(1,now-g.lastTime);if(Math.hypot(t.clientX-g.x,t.clientY-g.y)>12)g.moved=true;if(g.pan&&pen===null){e.preventDefault();node.scrollLeft+=dx;node.scrollTop+=dy;g.vx=Math.max(-2.5,Math.min(2.5,dx/dt));g.vy=Math.max(-2.5,Math.min(2.5,dy/dt))}g.lastX=t.clientX;g.lastY=t.clientY;g.lastTime=now}}
    function end(e){const g=gesture.current;if(!g)return;if(e.type==='touchcancel'){gesture.current=null;clearPreview();return}if(g.pinch){if(e.touches.length>=2)return;gesture.current=null;anchor.current={...g.anchor,clientX:g.point.x,clientY:g.point.y};if(Math.abs(g.next-current.current)<.0001){clearPreview();const slot=document.getElementById(g.anchor.id);if(slot){const r=slot.getBoundingClientRect();node.scrollLeft+=r.left+g.anchor.x*r.width-g.point.x;node.scrollTop+=r.top+g.anchor.y*r.height-g.point.y}anchor.current=null}else{setAutoScale(false);setScale(g.next)}if(e.touches.length===1){const t=e.touches[0];gesture.current={x:t.clientX,y:t.clientY,lastX:t.clientX,lastY:t.clientY,lastTime:performance.now(),vx:0,vy:0,pan:true,moved:true,time:Date.now(),pinch:false}}return}if(e.touches.length)return;gesture.current=null;if(g.pan&&g.moved&&pen===null&&performance.now()-g.lastTime<80)coast(g.vx,g.vy);if(g.moved||Date.now()-g.time>300||!e.changedTouches.length)return;
      if(e.target.closest?.('.region-layer')){lastTap.current=null;return}
      const t=e.changedTouches[0],prev=lastTap.current;lastTap.current={x:t.clientX,y:t.clientY,time:Date.now()};if(prev&&Date.now()-prev.time<320&&Math.hypot(prev.x-t.clientX,prev.y-t.clientY)<30){e.preventDefault();lastTap.current=null;
      const back=zoomBack.current;zoomBack.current=null;
      if(back&&Math.abs(current.current-back.zoomed)<.001)restore(back,t.clientX,t.clientY);
      else if(current.current>=4.99)restore({auto:true},t.clientX,t.clientY);
      else{const zoomed=Math.min(5,current.current*1.8);zoomBack.current={scale:current.current,auto:auto.current,zoomed};setZoom(zoomed,t.clientX,t.clientY)}}}
    node.addEventListener('pointerdown',pointerDown,true);window.addEventListener('pointerup',pointerUp,true);window.addEventListener('pointercancel',pointerUp,true);
    node.addEventListener('touchstart',start,{passive:true});node.addEventListener('touchmove',move,{passive:false});node.addEventListener('touchend',end,{passive:false});node.addEventListener('touchcancel',end);
    return()=>{stopMomentum();clearPreview();node.removeEventListener('pointerdown',pointerDown,true);window.removeEventListener('pointerup',pointerUp,true);window.removeEventListener('pointercancel',pointerUp,true);node.removeEventListener('touchstart',start);node.removeEventListener('touchmove',move);node.removeEventListener('touchend',end);node.removeEventListener('touchcancel',end)};
  },[scroller,setScale,setAutoScale,enabled]);
}
