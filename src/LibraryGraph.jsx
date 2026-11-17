import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Dropdown,FolderFilter,TagFilter} from './fields.jsx';
import {getPreference,savePreference,usePreference} from './preferences.js';
import {forceCenter,forceCollide,forceLink,forceManyBody,forceSimulation,forceX,forceY} from 'd3-force';

// 노드 크기: 화면에 보이는 노드끼리 피인용 수를 로그 비율로 비교한다(가장 적은 노드 5px, 가장 많은 노드 14px).
// 그래프는 피인용 500회 이상만 보여 같은 해·분야 백분위는 대부분 상위 몇 %로 몰려 크기 차이가 나지 않는다.
const radius=n=>n.r??8;
function sizeNodes(nodes){const logs=nodes.map(n=>Math.log10(Math.max(1,n.citation_count||0))),min=Math.min(...logs),max=Math.max(...logs);nodes.forEach((n,i)=>{n.r=max>min?5+(logs[i]-min)/(max-min)*9:8})}
const COLUMN=170,MAX_COLUMNS=15;
// 연도 칸: 논문이 있는 해만 만들고, 15칸을 넘으면 가장 오래된 해들을 첫 칸에 묶는다. x는 그래프 좌표.
export function yearColumns(years){
  const unique=[...new Set(years.filter(Number.isInteger))].sort((a,b)=>a-b);if(!unique.length)return [];
  const split=unique.length>MAX_COLUMNS?unique.length-(MAX_COLUMNS-1):0,old=unique.slice(0,split);
  const columns=[...(old.length?[{label:`~${old.at(-1)}`,years:old}]:[]),...unique.slice(split).map(y=>({label:String(y),years:[y]}))];
  return columns.map((c,i)=>{const center=(i-(columns.length-1)/2)*COLUMN;return {...c,center,left:center-COLUMN/2,right:center+COLUMN/2}});
}
export const unmatchedStatus={linked:'인용 그래프에 연결됨',identifying:'식별자 확인 중',pending:'OpenAlex 연결 대기',not_found:'OpenAlex에서 찾지 못함',no_identifier:'DOI·arXiv 식별자 없음',failed:'연결 실패'};

// overrides: 서버 반영을 기다리지 않고 바로 보일 논문 상태(읽을 목록 등). 노드 id(논문 work id) 또는 서재 항목 id → paper에 덮어쓸 값.
// revision이 바뀌면 화면을 비우지 않고 조용히 다시 받아, 남아 있는 노드의 위치와 확대·이동 상태를 그대로 둔다.
const NO_OVERRIDES=new Map();
export default function LibraryGraph({api,onSelect,selected,revision,tags=[],folders=[],overrides=NO_OVERRIDES}){
 // 태그·폴더 필터는 고르는 즉시 그 논문들만 시작점으로 다시 불러온다.
 const [tagFilter,setTagFilter]=useState([]),[folderFilter,setFolderFilter]=useState([]),scope=[...tagFilter.map(t=>'&tag='+encodeURIComponent(t)),...folderFilter.map(f=>'&folder='+f)].join('');
 // 마지막으로 적용한 탐색 설정과 배치 방식은 계정에 기억한다.
 const initial={depth:getPreference('graph.depth',2),priorDepth:getPreference('graph.priorDepth',1),minimum:getPreference('graph.minimum',500)};
 const [depth,setDepth]=useState(initial.depth),[priorDepth,setPriorDepth]=useState(initial.priorDepth),[minimum,setMinimum]=useState(initial.minimum),[settings,setSettings]=useState(initial);
 const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[shape,setShape]=useState(null),[arrangement,setArrangement]=usePreference('graph.arrangement','free'),[view,setView]=useState({x:0,y:0,k:1}),[size,setSize]=useState({width:1000,height:700});
 const graph=useRef({nodes:[],edges:[]}),simulation=useRef(),drag=useRef(),touches=useRef(new Map()),pinch=useRef(null),svg=useRef(),lineEls=useRef([]),nodeEls=useRef([]),columnOf=useRef(new Map()),select=useRef(onSelect);select.current=onSelect;
 const loadedKey=useRef('');
 useEffect(()=>{let live=true;const key=`${settings.depth}|${settings.priorDepth}|${settings.minimum}|${scope}`,quiet=loadedKey.current===key;if(!quiet)setBusy(true);setError('');api(`/api/library/graph?depth=${settings.depth}&priorDepth=${settings.priorDepth}&minimum=${settings.minimum}${scope}`).then(result=>{if(live){loadedKey.current=key;setData(result)}}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setBusy(false)});return()=>{live=false}},[settings,revision,scope]);
 useEffect(()=>{if(!data)return;
  // 이미 그려진 노드는 그 자리에서 시작하고, 새 노드는 연결된 기존 노드 근처에서 시작한다. 기존 노드가 있으면 약하게만 다시 움직인다.
  const old=new Map(graph.current.nodes.map(n=>[n.id,n])),near=new Map();for(const e of data.edges){if(old.has(e.source))near.set(e.target,old.get(e.source));if(old.has(e.target))near.set(e.source,old.get(e.target))}
  const nodes=data.nodes.map(n=>{const o=old.get(n.id)||near.get(n.id),jitter=old.has(n.id)?0:20;return o?.x!=null?{...n,x:o.x+(Math.random()-.5)*jitter,y:o.y+(Math.random()-.5)*jitter}:{...n}}),edges=data.edges.map(e=>({...e}));sizeNodes(nodes);graph.current={nodes,edges};
  const kept=nodes.some(n=>old.has(n.id));
  const sim=forceSimulation(nodes).alpha(kept?.3:1).force('link',forceLink(edges).id(n=>n.id).distance(90).strength(.2)).force('charge',forceManyBody().strength(-100)).force('collision',forceCollide(n=>radius(n)+14)).force('center',forceCenter(0,0)).on('tick',tick);simulation.current=sim;setShape({nodes,edges});return()=>{sim.stop();simulation.current=null};
 },[data]);
 // 연도별 배치: 연도가 있는 노드는 자기 칸으로 끌고 칸 밖으로 못 나가게 한다. 연도를 모르는 노드는 연결된 노드들의 평균 칸 위치로 약하게 끈다.
 const columns=useMemo(()=>arrangement==='year'&&shape?yearColumns(shape.nodes.map(n=>n.year)):[],[arrangement,shape]);
 const columnKey=useRef(null);
 useEffect(()=>{const sim=simulation.current;if(!sim||!shape)return;
  const key=columns.map(c=>c.years.join(',')).join('|'),changed=columnKey.current!==key;columnKey.current=key;
  const byYear=new Map(columns.flatMap(c=>c.years.map(y=>[y,c])));columnOf.current=byYear;
  // 연도별에서는 칸 안에 머물도록 x축 힘을 세게, 인용 연결은 약하게 한다.
  sim.force('link').strength(columns.length?.04:.2);
  if(!columns.length)sim.force('x',null).force('y',null).force('center',forceCenter(0,0));
  else{
   const neighbors=new Map(shape.nodes.map(n=>[n.id,[]]));for(const e of shape.edges){neighbors.get(e.source.id)?.push(e.target);neighbors.get(e.target.id)?.push(e.source)}
   const target=n=>{const own=byYear.get(n.year);if(own)return own.center;const xs=neighbors.get(n.id).map(m=>byYear.get(m.year)?.center).filter(x=>x!=null);return xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:0};
   sim.force('center',null).force('x',forceX(target).strength(n=>byYear.has(n.year)?.8:.15)).force('y',forceY(0).strength(.04));
   if(changed){const width=svg.current?.clientWidth||size.width;setView({x:0,y:0,k:Math.min(1,Math.max(.2,(width-40)/(columns.length*COLUMN)))})}
  }
  sim.alpha(changed?.8:Math.max(sim.alpha(),.3)).restart();
 },[columns]);
 function tick(){for(const n of graph.current.nodes){const c=columnOf.current.get(n.year);if(c)n.x=Math.max(c.left+14,Math.min(c.right-14,n.x))}draw()}
 // 시뮬레이션 틱마다 React로 노드 수백 개를 다시 그리면 이동·확대가 끊기므로 좌표만 DOM에 직접 반영한다.
 function draw(){const {nodes,edges}=graph.current;edges.forEach((e,i)=>{const l=lineEls.current[i];if(l){l.setAttribute('x1',e.source.x);l.setAttribute('y1',e.source.y);l.setAttribute('x2',e.target.x);l.setAttribute('y2',e.target.y)}});nodes.forEach((n,i)=>nodeEls.current[i]?.setAttribute('transform',`translate(${n.x} ${n.y})`))}
 // 논문 정보 패널에 보이는 논문의 노드는 포커스가 다른 곳으로 옮겨 가도 하이라이트를 유지한다.
 const withOverride=n=>{const o=overrides.get(n.id)||(n.paper&&overrides.get(n.paper.id));return o?{...n,paper:{...(n.paper||{}),...o}}:n};
 const isSelected=raw=>{const n=withOverride(raw);return Boolean(selected&&(n.paper?.id?!selected.external&&selected.id===n.paper.id:selected.external&&selected.id===n.id))};
 const content=useMemo(()=>shape&&<>{shape.edges.map((e,i)=><line key={i} ref={el=>{lineEls.current[i]=el}} x1={e.source.x} y1={e.source.y} x2={e.target.x} y2={e.target.y} style={{stroke:'var(--border-strong)'}} strokeWidth="1" markerEnd="url(#graph-arrow)"/>)}{shape.nodes.map((n,i)=><g key={n.id} ref={el=>{nodeEls.current[i]=el}} transform={`translate(${n.x||0} ${n.y||0})`} className={isSelected(n)?'selected':undefined} onPointerDown={e=>down(e,n)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select.current(withOverride(n))}}} tabIndex="0" role="button" aria-label={n.title}><title>{n.title} · 피인용 {n.citation_count}{n.percentile!=null&&` · 상위 ${Math.max(1,Math.round((1-n.percentile)*100))}%`}</title>{withOverride(n).paper?<rect x={-radius(n)-1} y={-radius(n)-1} width={radius(n)*2+2} height={radius(n)*2+2} rx="4" style={withOverride(n).paper.in_reading_list?{fill:'var(--reading-node)',stroke:'var(--primary)',strokeWidth:2,strokeDasharray:'3 2'}:{fill:'var(--primary)'}}/>:<circle r={radius(n)} style={{fill:'var(--accent)'}}/>}</g>)}</>,[shape,selected,overrides]);
 // The SVG uses pixel units; the graph origin sits at the canvas center plus the pan offset.
 useEffect(()=>{const node=svg.current;if(!node)return;
  const observer=new ResizeObserver(()=>setSize({width:node.clientWidth,height:node.clientHeight}));observer.observe(node);
  function wheel(e){e.preventDefault();const b=node.getBoundingClientRect(),sx=e.clientX-b.left-b.width/2,sy=e.clientY-b.top-b.height/2;
   setView(v=>{const k=Math.max(.2,Math.min(4,v.k*Math.exp(-e.deltaY*.0015)));return {k,x:sx-(sx-v.x)*k/v.k,y:sy-(sy-v.y)*k/v.k}})}
  node.addEventListener('wheel',wheel,{passive:false});return()=>{observer.disconnect();node.removeEventListener('wheel',wheel)};
 },[data?.nodes.length>0]);
 function point(e){const b=svg.current.getBoundingClientRect();return {x:(e.clientX-b.left-b.width/2-view.x)/view.k,y:(e.clientY-b.top-b.height/2-view.y)/view.k}}
 function down(e,node){e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);drag.current={node,startX:e.clientX,startY:e.clientY,moved:false}}
 // 배경에 닿은 두 손가락 사이 거리로 확대하고, 두 손가락 가운데 지점의 그래프 위치는 그대로 둔다.
 function fingers(){const [a,b]=[...touches.current.values()],r=svg.current.getBoundingClientRect();return {dist:Math.hypot(a.x-b.x,a.y-b.y)||1,mid:{x:(a.x+b.x)/2-r.left-r.width/2,y:(a.y+b.y)/2-r.top-r.height/2}}}
 function background(e){if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);touches.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(touches.current.size===2){drag.current=null;pinch.current={...fingers(),view}}else if(!drag.current)drag.current={startX:e.clientX,startY:e.clientY,view,moved:false}}
 function move(e){if(touches.current.has(e.pointerId))touches.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pinch.current){if(touches.current.size<2)return;const p=pinch.current,now=fingers(),k=Math.max(.2,Math.min(4,p.view.k*now.dist/p.dist)),cx=(p.mid.x-p.view.x)/p.view.k,cy=(p.mid.y-p.view.y)/p.view.k;setView({k,x:now.mid.x-cx*k,y:now.mid.y-cy*k});return}
  if(!drag.current)return;const d=drag.current;if(!d.moved&&Math.hypot(e.clientX-d.startX,e.clientY-d.startY)>3){d.moved=true;if(d.node)simulation.current?.alphaTarget(.2).restart()}if(!d.moved)return;if(d.node){const p=point(e),c=columnOf.current.get(d.node.year);d.node.fx=c?Math.max(c.left+14,Math.min(c.right-14,p.x)):p.x;d.node.fy=p.y}else setView({...d.view,x:d.view.x+e.clientX-d.startX,y:d.view.y+e.clientY-d.startY})}
 function up(e){touches.current.delete(e?.pointerId);if(pinch.current){if(touches.current.size<2)pinch.current=null;return}if(!drag.current)return;const d=drag.current;drag.current=null;if(!d.node)return;if(d.moved){d.node.fx=null;d.node.fy=null;simulation.current?.alphaTarget(0)}else onSelect(withOverride(d.node))}
 const number=(label,value,set,options)=><div className="graph-option">{label}<Dropdown label={label} value={Number(value)} onChange={set} options={options.map(n=>({value:n,label:String(n)}))}/></div>;
 return <section className="graph-section"><form className="graph-controls" onSubmit={e=>{e.preventDefault();onSelect(null);const next={depth:Number(depth),priorDepth:Number(priorDepth),minimum:Number(minimum)};setSettings(next);savePreference('graph.depth',next.depth);savePreference('graph.priorDepth',next.priorDepth);savePreference('graph.minimum',next.minimum)}}>
  <label>피인용 ≥<input aria-label="피인용수 하한" type="number" min="500" max="2147483647" step="100" value={minimum} onChange={e=>setMinimum(e.target.value)} required/></label>
  {number('후속 연구 깊이',depth,setDepth,[0,1,2,3,4,5])}{number('선행 연구 깊이',priorDepth,setPriorDepth,[0,1,2,3,4,5])}
  <button className="primary" disabled={busy}>{busy?'불러오는 중…':'적용'}</button>
  <TagFilter tags={tags} selected={tagFilter} onChange={v=>{onSelect(null);setTagFilter(v)}}/><FolderFilter folders={folders} selected={folderFilter} onChange={v=>{onSelect(null);setFolderFilter(v)}}/>
  <div className="segmented" role="group" aria-label="배치">{[['free','자유 배치'],['year','연도별']].map(([value,label])=><button type="button" key={value} aria-pressed={arrangement===value} onClick={()=>setArrangement(value)}>{label}</button>)}</div>
  {data?.unmatched.length>0&&<details className="graph-unmatched"><summary>연결되지 않은 논문 {data.unmatched.length}편</summary><ul>{data.unmatched.map(p=><li key={p.id}>{p.title} <span className="muted">· {unmatchedStatus[p.status]}</span></li>)}</ul></details>}
 </form>
 {error&&<p className="error" role="alert">{error}</p>}{data?.truncated&&<p className="graph-note" role="status">결과가 많아 일부만 표시합니다. 피인용수 하한을 높이거나 깊이를 줄여 보세요.</p>}
 <div className="graph-stage">{data?.nodes.length>0?<><svg ref={svg} className="graph-canvas" role="img" aria-label="논문 인용 그래프" onPointerDown={background} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
 {columns.length>0&&<g className="year-columns" aria-hidden="true">{[...columns.map(c=>c.left),columns.at(-1).right].map((x,i)=><line key={i} x1={size.width/2+view.x+x*view.k} x2={size.width/2+view.x+x*view.k} y1="0" y2={size.height}/>)}{columns.map(c=><text key={c.label} x={size.width/2+view.x+c.center*view.k} y="18" textAnchor="middle">{c.label}</text>)}</g>}
 <defs><marker id="graph-arrow" viewBox="0 0 10 10" refX="18" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" style={{fill:'var(--text-3)'}}/></marker></defs><g transform={`translate(${size.width/2+view.x} ${size.height/2+view.y}) scale(${view.k})`}>{content}</g></svg>
  <div className="graph-zoom"><button onClick={()=>setView(v=>({...v,k:Math.min(4,v.k*1.25)}))} aria-label="그래프 확대">+</button><button onClick={()=>setView(v=>({...v,k:Math.max(.2,v.k/1.25)}))} aria-label="그래프 축소">−</button><button onClick={()=>setView({x:0,y:0,k:1})} aria-label="위치 초기화" title="위치 초기화">⟲</button></div>
  <div className="graph-legend"><span><i className="graph-owned"/>내 라이브러리</span><span><i className="graph-reading"/>읽기 목록</span><span><i className="graph-external"/>관련 논문</span><span>→ 인용한 논문 방향</span><span>크기: 피인용 수</span></div></>
  :<p className="graph-empty muted">{busy?'그래프를 불러오는 중…':data?(scope?'고른 태그·폴더에 해당하는 연결된 논문이 없습니다.':'연결된 라이브러리 논문이 없습니다.'):''}</p>}</div>
 <p className="graph-hint">노드를 눌러 논문 정보를 확인하세요. 노드나 빈 공간을 드래그해 이동하고, 마우스 휠로 확대·축소할 수 있습니다. 수집된 인용 관계만 표시됩니다.</p>
 </section>
}
