import React,{useEffect,useRef,useState} from 'react';
import {forceCenter,forceCollide,forceLink,forceManyBody,forceSimulation} from 'd3-force';

export const unmatchedStatus={linked:'인용 그래프에 연결됨',identifying:'식별자 확인 중',pending:'OpenAlex 연결 대기',not_found:'OpenAlex에서 찾지 못함',no_identifier:'DOI·arXiv 식별자 없음',failed:'연결 실패'};

export default function LibraryGraph({api,onSelect,revision}){
 const [depth,setDepth]=useState(2),[priorDepth,setPriorDepth]=useState(1),[minimum,setMinimum]=useState(500),[settings,setSettings]=useState({depth:2,priorDepth:1,minimum:500});
 const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[frame,setFrame]=useState(0),[view,setView]=useState({x:0,y:0,k:1}),[size,setSize]=useState({width:1000,height:700});
 const graph=useRef({nodes:[],edges:[]}),simulation=useRef(),drag=useRef(),svg=useRef();
 useEffect(()=>{let live=true;setBusy(true);setError('');api(`/api/library/graph?depth=${settings.depth}&priorDepth=${settings.priorDepth}&minimum=${settings.minimum}`).then(result=>{if(live)setData(result)}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setBusy(false)});return()=>{live=false}},[settings,revision]);
 useEffect(()=>{if(!data)return;const nodes=data.nodes.map(n=>({...n})),edges=data.edges.map(e=>({...e}));graph.current={nodes,edges};
  const sim=forceSimulation(nodes).force('link',forceLink(edges).id(n=>n.id).distance(90).strength(.2)).force('charge',forceManyBody().strength(-100)).force('collision',forceCollide(22)).force('center',forceCenter(0,0)).on('tick',()=>setFrame(n=>n+1));simulation.current=sim;return()=>{sim.stop();simulation.current=null};
 },[data]);
 // The SVG uses pixel units; the graph origin sits at the canvas center plus the pan offset.
 useEffect(()=>{const node=svg.current;if(!node)return;
  const observer=new ResizeObserver(()=>setSize({width:node.clientWidth,height:node.clientHeight}));observer.observe(node);
  function wheel(e){e.preventDefault();const b=node.getBoundingClientRect(),sx=e.clientX-b.left-b.width/2,sy=e.clientY-b.top-b.height/2;
   setView(v=>{const k=Math.max(.2,Math.min(4,v.k*Math.exp(-e.deltaY*.0015)));return {k,x:sx-(sx-v.x)*k/v.k,y:sy-(sy-v.y)*k/v.k}})}
  node.addEventListener('wheel',wheel,{passive:false});return()=>{observer.disconnect();node.removeEventListener('wheel',wheel)};
 },[data?.nodes.length>0]);
 function point(e){const b=svg.current.getBoundingClientRect();return {x:(e.clientX-b.left-b.width/2-view.x)/view.k,y:(e.clientY-b.top-b.height/2-view.y)/view.k}}
 function down(e,node){e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);drag.current={node,startX:e.clientX,startY:e.clientY,moved:false};node.fx=node.x;node.fy=node.y;simulation.current?.alphaTarget(.2).restart()}
 function move(e){if(!drag.current)return;const d=drag.current;if(Math.hypot(e.clientX-d.startX,e.clientY-d.startY)>3)d.moved=true;if(d.node){const p=point(e);d.node.fx=p.x;d.node.fy=p.y}else setView({...d.view,x:d.view.x+e.clientX-d.startX,y:d.view.y+e.clientY-d.startY})}
 function up(){if(!drag.current)return;const d=drag.current;if(d.node){d.node.fx=null;d.node.fy=null;simulation.current?.alphaTarget(0);if(!d.moved)onSelect(d.node)}drag.current=null}
 const number=(label,value,set,options)=><label>{label}<select aria-label={label} value={value} onChange={e=>set(e.target.value)}>{options.map(n=><option key={n} value={n}>{n}</option>)}</select></label>;
 return <section className="graph-section"><form className="graph-controls" onSubmit={e=>{e.preventDefault();onSelect(null);setSettings({depth:Number(depth),priorDepth:Number(priorDepth),minimum:Number(minimum)})}}>
  <label>피인용 ≥<input aria-label="피인용수 하한" type="number" min="500" max="2147483647" step="100" value={minimum} onChange={e=>setMinimum(e.target.value)} required/></label>
  {number('후속 연구 깊이',depth,setDepth,[0,1,2,3,4,5])}{number('선행 연구 깊이',priorDepth,setPriorDepth,[0,1,2,3,4,5])}
  <button className="primary" disabled={busy}>{busy?'불러오는 중…':'적용'}</button>
  {data?.unmatched.length>0&&<details className="graph-unmatched"><summary>연결되지 않은 논문 {data.unmatched.length}편</summary><ul>{data.unmatched.map(p=><li key={p.id}>{p.title} <span className="muted">· {unmatchedStatus[p.status]}</span></li>)}</ul></details>}
 </form>
 {error&&<p className="error" role="alert">{error}</p>}{data?.truncated&&<p className="graph-note" role="status">결과가 많아 일부만 표시합니다. 피인용수 하한을 높이거나 깊이를 줄여 보세요.</p>}
 <div className="graph-stage">{data?.nodes.length>0?<><svg ref={svg} className="graph-canvas" role="img" aria-label="논문 인용 그래프" onPointerDown={e=>{if(e.target===e.currentTarget){e.currentTarget.setPointerCapture(e.pointerId);drag.current={startX:e.clientX,startY:e.clientY,view,moved:false}}}} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
 <defs><marker id="graph-arrow" viewBox="0 0 10 10" refX="18" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" style={{fill:'var(--text-3)'}}/></marker></defs><g transform={`translate(${size.width/2+view.x} ${size.height/2+view.y}) scale(${view.k})`}>{graph.current.edges.map((e,i)=><line key={i} x1={e.source.x} y1={e.source.y} x2={e.target.x} y2={e.target.y} style={{stroke:'var(--border-strong)'}} strokeWidth="1" markerEnd="url(#graph-arrow)"/>)}{graph.current.nodes.map(n=><g key={n.id} transform={`translate(${n.x||0} ${n.y||0})`} onPointerDown={e=>down(e,n)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(n)}}} tabIndex="0" role="button" aria-label={n.title}><title>{n.title} · 피인용 {n.citation_count}</title>{n.paper?<rect x="-9" y="-9" width="18" height="18" rx="4" style={{fill:'var(--primary)'}}/>:<circle r="8" style={{fill:'var(--accent)'}}/>}</g>)}</g></svg>
  <div className="graph-zoom"><button onClick={()=>setView(v=>({...v,k:Math.min(4,v.k*1.25)}))} aria-label="그래프 확대">+</button><button onClick={()=>setView(v=>({...v,k:Math.max(.2,v.k/1.25)}))} aria-label="그래프 축소">−</button><button onClick={()=>setView({x:0,y:0,k:1})} aria-label="위치 초기화" title="위치 초기화">⟲</button></div>
  <div className="graph-legend"><span><i className="graph-owned"/>내 라이브러리</span><span><i className="graph-external"/>관련 논문</span><span>→ 인용한 논문 방향</span></div></>
  :<p className="graph-empty muted">{busy?'그래프를 불러오는 중…':data?'연결된 라이브러리 논문이 없습니다.':''}</p>}</div>
 <p className="graph-hint">노드를 눌러 논문 정보를 확인하세요. 노드나 빈 공간을 드래그해 이동하고, 마우스 휠로 확대·축소할 수 있습니다. 수집된 인용 관계만 표시됩니다.</p>
 </section>
}
