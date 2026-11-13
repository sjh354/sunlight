import {useEffect,useLayoutEffect,useRef} from 'react';

// Keep the same PDF point beneath the fingers after React resizes the pages.
export function usePdfTouchZoom(scroller,scale,setScale,setAutoScale,enabled,autoScale=false){
  const current=useRef(scale),auto=useRef(autoScale),anchor=useRef(null),gesture=useRef(null),lastTap=useRef(null),zoomBack=useRef(null);
  current.current=scale;auto.current=autoScale;
  useLayoutEffect(()=>{
    const a=anchor.current,node=scroller.current;if(!a||!node)return;
    const slot=document.getElementById(a.id);if(slot){const box=slot.getBoundingClientRect();node.scrollLeft+=box.left+a.x*box.width-a.clientX;node.scrollTop+=box.top+a.y*box.height-a.clientY}anchor.current=null;
  },[scale,scroller]);
  useEffect(()=>{
    const node=scroller.current;if(!node||!enabled)return;
    // 손가락 아래 PDF 지점을 기억해 두면 배율이 바뀐 뒤 그 지점을 같은 화면 위치로 되돌린다.
    function anchorAt(x,y){
      const slot=[...node.querySelectorAll('.page-slot')].find(el=>{const r=el.getBoundingClientRect();return y>=r.top&&y<=r.bottom})||node.querySelector('.page-slot');
      if(!slot)return false;const box=slot.getBoundingClientRect();anchor.current={id:slot.id,x:(x-box.left)/box.width,y:(y-box.top)/box.height,clientX:x,clientY:y};return true;
    }
    function setZoom(value,x,y){const next=Math.max(.15,Math.min(5,value));if(Math.abs(next-current.current)<.0001){anchor.current=null;return}if(!anchorAt(x,y))return;setAutoScale(false);setScale(next)}
    // 확대 전 배율로 돌아간다. 폭 맞춤이었으면 폭 맞춤을 다시 켠다(화면 회전 때 다시 맞춰진다).
    function restore(back,x,y){if(!anchorAt(x,y))return;if(back.scale)setScale(back.scale);setAutoScale(Boolean(back.auto))}
    const midpoint=t=>({x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2});
    const distance=t=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
    function start(e){if(e.touches.length===2){gesture.current={distance:distance(e.touches),scale:current.current,pinch:true};lastTap.current=null;window.getSelection()?.removeAllRanges()}else if(e.touches.length===1){gesture.current={x:e.touches[0].clientX,y:e.touches[0].clientY,time:Date.now(),pinch:false}}}
    function move(e){const g=gesture.current;if(!g)return;if(e.touches.length===2&&g.pinch){e.preventDefault();const p=midpoint(e.touches);setZoom(g.scale*distance(e.touches)/g.distance,p.x,p.y)}else if(e.touches.length===1&&Math.hypot(e.touches[0].clientX-g.x,e.touches[0].clientY-g.y)>12)g.moved=true}
    function end(e){const g=gesture.current;if(!g||e.touches.length)return;gesture.current=null;if(g.pinch||g.moved||Date.now()-g.time>300||!e.changedTouches.length)return;
      // 영역 설명 모드의 탭은 영역 선택에 쓰므로 더블탭 확대로 보지 않는다.
      if(e.target.closest?.('.region-layer')){lastTap.current=null;return}
      const t=e.changedTouches[0],prev=lastTap.current;lastTap.current={x:t.clientX,y:t.clientY,time:Date.now()};if(prev&&Date.now()-prev.time<320&&Math.hypot(prev.x-t.clientX,prev.y-t.clientY)<30){e.preventDefault();lastTap.current=null;
      // 더블탭으로 확대한 배율 그대로면 확대 전으로 돌아간다. 그사이 핀치·버튼으로 배율을 바꿨으면 그 배율에서 새로 확대한다.
      // 이미 최대 배율이라 더 확대할 수 없으면 폭 맞춤으로 돌아간다.
      const back=zoomBack.current;zoomBack.current=null;
      if(back&&Math.abs(current.current-back.zoomed)<.001)restore(back,t.clientX,t.clientY);
      else if(current.current>=4.99)restore({auto:true},t.clientX,t.clientY);
      else{const zoomed=Math.min(5,current.current*1.8);zoomBack.current={scale:current.current,auto:auto.current,zoomed};setZoom(zoomed,t.clientX,t.clientY)}}}
    node.addEventListener('touchstart',start,{passive:true});node.addEventListener('touchmove',move,{passive:false});node.addEventListener('touchend',end,{passive:false});node.addEventListener('touchcancel',end);
    return()=>{node.removeEventListener('touchstart',start);node.removeEventListener('touchmove',move);node.removeEventListener('touchend',end);node.removeEventListener('touchcancel',end)};
  },[scroller,setScale,setAutoScale,enabled]);
}
