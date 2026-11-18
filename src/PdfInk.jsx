import React,{useEffect,useRef,useState} from 'react';
import {Copy,Trash2} from 'lucide-react';
import {getStroke} from 'perfect-freehand';
import {pagePoint} from './pdfCoordinates.js';
import {recognize} from './inkShapes.js';
import {bounds,clampMove,clampScale,pickStrokes,transformBox} from './inkLasso.js';

function distance(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)}
function crosses(a,b,c,d){const side=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);const x=side(a,b,c),y=side(a,b,d),z=side(c,d,a),w=side(c,d,b);return x*y<0&&z*w<0}
function hits(a,b,c,d,r){return crosses(a,b,c,d)||Math.min(distance(a,c,d),distance(b,c,d),distance(c,a,b),distance(d,a,b))<=r}
// 펜의 지우개 끝(buttons 32, Wacom 등)이나 옆 버튼(buttons 2, 갤럭시 S펜)을 누른 채 쓰는 획은 지우개로 처리한다.
const penEraser=e=>e.pointerType==='pen'&&Boolean(e.buttons&34||e.button===2||e.button===5);
// 그은 채 HOLD_MS 동안 HOLD_SLOP(화면 px) 안에 멈추면 도형(recognize)이나 시작점부터의 직선으로 바꾼다. 직선은 떼기 전까지 끝점을 옮길 수 있고 도형은 그대로 둔다.
const HOLD_MS=500,HOLD_SLOP=4;
// 도구별 마우스 커서: Lucide 아이콘 모양에 흰 테두리를 두르고, 펜·형광펜은 현재 색으로 채운다. 숫자는 아이콘 끝(hotspot) 좌표.
const CURSORS={pen:[[['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',1]],4,24],
  highlighter:[[['M9 11 3 17v3h9l3-3z',1],['m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4',0]],5,22],
  erase:[[['M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21',0],['m5.082 11.09 8.828 8.828',0]],8,20]};
function inkCursor(mode,color){if(mode==='lasso')return 'crosshair';const [paths,x,y]=CURSORS[mode]||CURSORS.pen,draw=(stroke,width,fill)=>paths.map(([d,filled])=>`<path d="${d}" fill="${filled&&fill?fill:'none'}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="-2 -2 28 28">${draw('#fff',4.5)}${draw('#1f2937',1.6,mode==='erase'?'':color)}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, crosshair`}

export const PEN_COLORS=[['남색','#17365d'],['검정','#171717'],['빨강','#d32f2f'],['파랑','#2563eb'],['초록','#15803d']];
// 형광펜 색은 텍스트 하이라이트(style.css의 .highlight-group 색)와 같다. 예전 형광펜 색으로 저장된 선은 짝이 되는 새 색으로 그린다.
export const MARKER_COLORS=[['노랑','#ffdd4a'],['분홍','#f3a4cf'],['초록','#7ee2a2'],['파랑','#82b9ff'],['보라','#c3a3f7']];
const OLD_MARKER={'#ffdc00':'#ffdd4a','#ff70b4':'#f3a4cf','#54d68a':'#7ee2a2','#59b8ff':'#82b9ff','#b995ff':'#c3a3f7'};
export const markerColor=color=>OLD_MARKER[String(color).toLowerCase()]||color;

// 선 테두리(perfect-freehand): 손떨림을 보정(smoothing·streamline)하고, 필압을 켜면 펜 선 굵기를 펜 압력에 따라 바꾼다.
// 형광펜, 마우스처럼 압력이 없는 선, 필압을 끈 경우에는 굵기가 일정하다. 굵기 기준(width)은 압력 0.5일 때의 지름이다.
function outline(points,{tool,width},pressure,last=true){
  const varying=pressure&&tool!=='highlighter'&&points.some(p=>p.length>2);
  const shape=getStroke(points.map(([x,y,p])=>[x*1000,y*1000,varying?p:.5]),{size:width||3,thinning:varying?.6:0,smoothing:.5,streamline:.4,simulatePressure:false,last});
  if(!shape.length)return '';
  return shape.reduce((d,[x0,y0],i,a)=>{const [x1,y1]=a[(i+1)%a.length];return d+` ${x0.toFixed(2)} ${y0.toFixed(2)} ${((x0+x1)/2).toFixed(2)} ${((y0+y1)/2).toFixed(2)}`},`M${shape[0][0].toFixed(2)} ${shape[0][1].toFixed(2)} Q`)+' Z';
}

// 선 테두리는 계산이 무거워 선 객체마다 기억해 둔다(필압 설정이 바뀌면 다시 계산).
const outlines=new WeakMap();
function strokeOutline(stroke,pressure){const hit=outlines.get(stroke);if(hit?.pressure===pressure)return hit.d;const d=outline(stroke.points,stroke,pressure);outlines.set(stroke,{pressure,d});return d}
const transformOf=t=>t?.s?`translate(${t.ax*1000} ${t.ay*1000}) scale(${t.s}) translate(${-t.ax*1000} ${-t.ay*1000})`:t?`translate(${t.dx*1000} ${t.dy*1000})`:undefined;

// lasso: 올가미 선택(Reader가 관리). {page, ids, select(page,ids), transform(t), recolor(tool,color), remove(), copy()}
export default function PdfInk({page,strokes,mode,style,onSave,onErase,lasso}){
  const [draft,setDraft]=useState(null),[cursor,setCursor]=useState(null),[preview,setPreview]=useState(null),active=useRef(null),draftPath=useRef(null),lassoLine=useRef(null),frame=useRef(0),svg=useRef(null);
  useEffect(()=>()=>{if(frame.current)cancelAnimationFrame(frame.current)},[]);
  const point=e=>{const {x,y}=pagePoint(e.currentTarget,e.clientX,e.clientY),p=[x,y];if(e.pointerType==='pen'&&e.pressure>0)p.push(Math.min(1,e.pressure));return p};
  const pressure=style.pressure!==false,own=strokes.filter(s=>s.page===page);
  function erase(from,to,el){const rect=el.getBoundingClientRect(),px=p=>({x:p[0]*rect.width,y:p[1]*rect.height}),a=px(from),b=px(to);for(const stroke of strokes){if(stroke.page!==page)continue;const pts=stroke.points.map(px),radius=10+(stroke.width||3)*rect.width/2000;for(let i=0;i<pts.length;i++){if(hits(a,b,pts[Math.max(0,i-1)],pts[i],radius)){onErase(stroke.id);break}}}}
  function down(e){
    if(e.pointerType==='touch'||e.target.closest?.('button,.ink-selection-bar'))return;
    const eraser=penEraser(e);if(e.button!==0&&!eraser)return;
    const strokeMode=eraser?'erase':mode,points=[point(e)];const box=e.currentTarget.getBoundingClientRect();active.current={id:e.pointerId,points,mode:strokeMode,style,size:[box.width,box.height]};
    if(strokeMode==='lasso'){
      // 고른 선의 모서리를 누르면 크기 조절(맞은편 모서리 고정), 상자 안을 누르면 옮기기, 그 밖은 새 올가미.
      const p=points[0],[w,h]=active.current.size,corners=selBox&&[[selBox.x0,selBox.y0],[selBox.x1,selBox.y0],[selBox.x1,selBox.y1],[selBox.x0,selBox.y1]],hit=corners?[[shownBox.x0,shownBox.y0],[shownBox.x1,shownBox.y0],[shownBox.x1,shownBox.y1],[shownBox.x0,shownBox.y1]].findIndex(c=>Math.hypot((c[0]-p[0])*w,(c[1]-p[1])*h)<16):-1;
      const inside=shownBox&&(p[0]-shownBox.x0)*w>=-8&&(shownBox.x1-p[0])*w>=-8&&(p[1]-shownBox.y0)*h>=-8&&(shownBox.y1-p[1])*h>=-8;
      Object.assign(active.current,hit>=0?{kind:'scale',box:selBox,corner:corners[hit],anchor:corners[(hit+2)%4]}:inside?{kind:'move',box:selBox}:{kind:'path'});
      if(hit<0&&!inside)lasso?.select(page,[]);
      e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();return;
    }
    if(strokeMode==='erase')erase(points[0],points[0],e.currentTarget);else{setDraft({points:[...points],style});hold(e)}e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();
  }
  function redraw(){if(!frame.current)frame.current=requestAnimationFrame(()=>{frame.current=0;if(active.current&&draftPath.current)draftPath.current.setAttribute('d',outline(active.current.points,active.current.style,pressure,false))})}
  function hold(e){const s=active.current;s.anchor={x:e.clientX,y:e.clientY};clearTimeout(s.timer);s.timer=setTimeout(()=>{if(active.current!==s||s.points.length<2)return;const shape=recognize(s.points,...s.size);if(!shape)return;if(shape.length===2)s.straight=true;else s.shape=true;s.points=shape;redraw()},HOLD_MS)}
  function move(e){
    const own=active.current?.id===e.pointerId;
    if(mode==='erase'||(own?active.current.mode==='erase':penEraser(e))){const r=e.currentTarget.getBoundingClientRect();setCursor({x:(e.clientX-r.left)/r.width*1000,y:(e.clientY-r.top)/r.height*1000,rx:10000/r.width,ry:10000/r.height})}else setCursor(null);
    if(!own)return;
    if(active.current.mode==='lasso'){
      const s=active.current,p=point(e);
      if(s.kind==='path'){s.points.push(p);if(!frame.current)frame.current=requestAnimationFrame(()=>{frame.current=0;if(active.current===s&&lassoLine.current)lassoLine.current.setAttribute('points',s.points.map(([x,y])=>`${x*1000},${y*1000}`).join(' '))})}
      else if(s.kind==='move'){const [dx,dy]=clampMove(s.box,p[0]-s.points[0][0],p[1]-s.points[0][1]);s.t={dx,dy};setPreview(s.t)}
      else{const [w,h]=s.size,d=(a,b)=>Math.hypot((a[0]-b[0])*w,(a[1]-b[1])*h);s.t={ax:s.anchor[0],ay:s.anchor[1],s:clampScale(s.box,...s.anchor,d(p,s.anchor)/(d(s.corner,s.anchor)||1))};setPreview(s.t)}
      return;
    }
    const events=e.getCoalescedEvents?.();
    for(const event of events?.length?events:[e]){const {x,y}=pagePoint(e.currentTarget,event.clientX,event.clientY),p=[x,y];if(event.pointerType==='pen'&&event.pressure>0)p.push(Math.min(1,event.pressure));if(active.current.mode==='erase')erase(active.current.points.at(-1),p,e.currentTarget);if(active.current.straight)active.current.points[1]=p;else if(!active.current.shape)active.current.points.push(p)}
    const s=active.current;if(s.mode==='erase')return;redraw();if(!s.straight&&!s.shape&&Math.hypot(e.clientX-s.anchor.x,e.clientY-s.anchor.y)>HOLD_SLOP)hold(e);
  }
  function end(e){if(active.current?.id!==e.pointerId)return;const stroke=active.current;active.current=null;clearTimeout(stroke.timer);if(frame.current)cancelAnimationFrame(frame.current);frame.current=0;
    if(stroke.mode==='lasso'){setPreview(null);lassoLine.current?.setAttribute('points','');if(stroke.kind==='path'){const ids=pickStrokes(own,stroke.points);lasso?.select(page,ids)}else if(stroke.t&&(stroke.t.s?Math.abs(stroke.t.s-1)>.001:stroke.t.dx||stroke.t.dy))lasso?.transform(stroke.t);return}
    setDraft(null);if(stroke.mode!=='erase'){const {pressure:_,...saved}=stroke.style;onSave(page,stroke.points,saved)}}
  function leave(){setCursor(null)}
  useEffect(()=>{const el=svg.current?.parentElement;if(!el||!mode)return;el.style.setProperty('--ink-cursor',inkCursor(mode,style.color));el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('pointerup',end);el.addEventListener('pointercancel',end);el.addEventListener('pointerleave',leave);return()=>{el.removeEventListener('pointerdown',down);el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',end);el.removeEventListener('pointercancel',end);el.removeEventListener('pointerleave',leave);el.style.removeProperty('--ink-cursor')}},[mode,style,strokes,onSave,onErase,lasso]);
  const marker=s=>s.tool==='highlighter',fill=style=>marker(style)?markerColor(style.color):style.color||'#17365d';
  const line=s=><path key={s.id} className="ink-line" d={strokeOutline(s,pressure)} fill={fill(s)}/>,draftLine=()=><path ref={draftPath} className="ink-line" d={outline(draft.points,draft.style,pressure,false)} fill={fill(draft.style)}/>;
  const chosen=new Set(lasso?.page===page?lasso.ids:[]),picked=own.filter(s=>chosen.has(s.id)),selBox=picked.length?bounds(picked):null,moved=selBox&&(preview?transformBox(selBox,preview):selBox),pad=picked.reduce((m,s)=>Math.max(m,(s.width||3)*(preview?.s||1)),0)/2000,shownBox=moved&&{x0:moved.x0-pad,y0:moved.y0-pad,x1:moved.x1+pad,y1:moved.y1+pad};
  const layer=highlighter=><>{own.filter(s=>marker(s)===highlighter&&!chosen.has(s.id)).map(line)}<g transform={transformOf(preview)}>{picked.filter(s=>marker(s)===highlighter).map(line)}</g>{draft&&marker(draft.style)===highlighter&&draftLine()}</>;
  // 형광펜은 텍스트 하이라이트처럼 글자 뒤 층에 곱하기로 섞어 칠하고, 층 전체에 투명도를 줘서 겹쳐도 진해지지 않게 한다.
  return <><svg className="pdf-ink-marker" viewBox="0 0 1000 1000" preserveAspectRatio="none">{layer(true)}</svg>
  <svg ref={svg} className={'pdf-ink'+(mode?' editing':'')} viewBox="0 0 1000 1000" preserveAspectRatio="none">
    {layer(false)}
    {mode==='lasso'&&<polyline ref={lassoLine} className="ink-lasso" points="" vectorEffect="non-scaling-stroke"/>}
    {cursor&&<ellipse cx={cursor.x} cy={cursor.y} rx={cursor.rx} ry={cursor.ry} fill="#64748b55" stroke="#64748b" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
  </svg>
  {shownBox&&<div className="ink-selection" aria-hidden="true" style={{left:`${shownBox.x0*100}%`,top:`${shownBox.y0*100}%`,width:`${(shownBox.x1-shownBox.x0)*100}%`,height:`${(shownBox.y1-shownBox.y0)*100}%`}}>{['nw','ne','se','sw'].map(c=><span key={c} className={'ink-handle '+c}/>)}</div>}
  {shownBox&&!preview&&mode==='lasso'&&<div className={'ink-selection-bar'+(shownBox.y0<.08?' below':'')} role="toolbar" aria-label="고른 필기" style={{left:`${shownBox.x0*100}%`,top:`${(shownBox.y0<.08?shownBox.y1:shownBox.y0)*100}%`}}>
    <button aria-label="고른 필기 지우기" title="지우기 (Delete)" onClick={()=>lasso.remove()}><Trash2/></button><button aria-label="고른 필기 복사" title="복사 (Ctrl+C)" onClick={()=>lasso.copy()}><Copy/></button>
    {picked.some(s=>!marker(s))&&PEN_COLORS.map(([name,color])=><button key={color} className="ink-dot" style={{background:color}} aria-label={`고른 펜 선 ${name}`} onClick={()=>lasso.recolor('pen',color)}/>)}
    {picked.some(marker)&&MARKER_COLORS.map(([name,color])=><button key={color} className="ink-dot marker" style={{background:color}} aria-label={`고른 형광펜 선 ${name}`} onClick={()=>lasso.recolor('highlighter',color)}/>)}
  </div>}</>;
}
