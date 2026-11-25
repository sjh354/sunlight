import React,{useState,useEffect,useRef} from 'react';
import MarkdownText from './Markdown.jsx';

export function useReading(id,api,onOpen){
  const [structure,setStructure]=useState(null),[error,setError]=useState(''),[target,setTarget]=useState(null),[action,setAction]=useState('translate'),[result,setResult]=useState(null),[running,setRunning]=useState(false),[mode,setMode]=useState(false);
  const generation=useRef(0),paper=useRef(id);paper.current=id;
  const stop=()=>{generation.current++;setRunning(false)};
  useEffect(()=>{let active=true;++generation.current;setStructure(null);setTarget(null);setResult(null);setRunning(false);setMode(false);setError('');
    api(`/api/papers/${id}/reading`).then(s=>{if(active&&Array.isArray(s.paragraphs))setStructure(s)}).catch(e=>{if(active)setError(e.message)});
    return()=>{active=false;generation.current++};
  },[id]);
  async function select(next,kind,execute=true){
    stop();const mine=generation.current;setTarget(next);setAction(kind);setResult(null);setError('');onOpen();
    try{
      let state=await api(`/api/papers/${id}/reading?target=${encodeURIComponent(next)}&action=${kind}`);
      if(paper.current!==id||generation.current!==mine)return;setResult(state);
      if(!execute||state.complete)return;
      setRunning(true);
      while(!state.complete&&generation.current===mine&&paper.current===id){
        state=await api(`/api/papers/${id}/reading`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({target:next,action:kind,version:structure.version})});
        if(paper.current!==id||generation.current!==mine)return;
        setResult(state);if(state.demo){setError('데모 모드에서는 번역·설명을 생성하지 않습니다.');break}
      }
    }catch(e){if(paper.current===id&&generation.current===mine)setError(e.message)}finally{if(paper.current===id&&generation.current===mine)setRunning(false)}
  }
  return {structure,error,target,action,result,running,mode,setMode,select,stop};
}

const rectStyle=r=>({left:`${r.x*100}%`,top:`${r.y*100}%`,width:`${r.w*100}%`,height:`${r.h*100}%`});
export function ReadingLayer({reading,number,disabled}){
  const ref=useRef(),[hover,setHover]=useState(null),[picked,setPicked]=useState(null);
  const s=reading.structure,scope=s?.sections.find(x=>x.id===(hover||reading.target)),paragraphs=(s?.paragraphs||[]).filter(p=>p.rects.some(r=>r.page===number)),sections=(s?.sections||[]).filter(p=>p.rects[0]?.page===number);
  useEffect(()=>{
    const page=ref.current?.parentElement;if(!page||disabled)return;
    const move=e=>{if(e.pointerType==='touch'||window.getSelection()?.toString())return;const b=page.getBoundingClientRect(),x=(e.clientX-b.left)/b.width,y=(e.clientY-b.top)/b.height;const p=paragraphs.find(p=>p.rects.some(r=>r.page===number&&x>=r.x&&x<=r.x+r.w&&y>=r.y&&y<=r.y+r.h));if(p)setHover(p.id)};
    const leave=()=>setHover(null);page.addEventListener('pointermove',move);page.addEventListener('pointerleave',leave);return()=>{page.removeEventListener('pointermove',move);page.removeEventListener('pointerleave',leave)};
  },[s,number,disabled]);
  useEffect(()=>{setPicked(null)},[reading.mode,disabled]);
  if(disabled)return null;
  function controls(item,section=false){const lines=item.rects.filter(r=>r.page===number),last=lines.at(-1),active=hover===item.id||picked===item.id||reading.target===item.id||!section&&scope&&Number(item.id.slice(1))>=scope.start&&Number(item.id.slice(1))<scope.end;
    return <div key={item.id} className={'reading-target'+(active?' active':'')+(section?' heading':'')} data-reading-id={item.id}>
      {lines.map((r,i)=><div key={i} className="reading-range" style={rectStyle(r)}/>)}
      {reading.mode&&!section&&<button className="reading-hit" style={rectStyle({x:Math.min(...lines.map(r=>r.x)),y:lines[0].y,w:Math.max(...lines.map(r=>r.x+r.w))-Math.min(...lines.map(r=>r.x)),h:last.y+last.h-lines[0].y})} aria-label={`${item.id} 문단 선택`} onClick={()=>setPicked(picked===item.id?null:item.id)}/>}
      <div className="reading-actions" onPointerEnter={()=>setHover(item.id)} onFocus={()=>setHover(item.id)} style={{left:`${Math.min(.96,Math.max(.5,last.x+last.w))*100}%`,top:`${(section?lines[0].y-.008:last.y+last.h)*100}%`}}>
        {section?<><div className="reading-section-buttons"><button aria-label={`${item.title} 전체 번역`} onClick={()=>reading.select(item.id,'translate')}>전체 번역</button><button aria-label={`${item.title} 전체 설명`} onClick={()=>reading.select(item.id,'explain')}>전체 설명</button></div><details className="reading-section-menu"><summary aria-label={`${item.title} 번역·설명 메뉴`}>⋯</summary><div><button onClick={()=>reading.select(item.id,'translate')}>전체 번역</button><button onClick={()=>reading.select(item.id,'explain')}>전체 설명</button></div></details></>:<><button aria-label={`${item.id} 문단 번역`} onClick={()=>reading.select(item.id,'translate')}>번역</button><button aria-label={`${item.id} 문단 설명`} onClick={()=>reading.select(item.id,'explain')}>설명</button></> }
      </div>
    </div>;
  }
  return <div ref={ref} className={'reading-layer'+(reading.mode?' choosing':'')}>{paragraphs.map(p=>controls(p))}{sections.map(p=>controls(p,true))}</div>;
}

export function ReadingPanel({reading,onLocate}){
  const {structure:s,target,action,result,running,error}=reading,p=s?.paragraphs.find(x=>x.id===target),section=s?.sections.find(x=>x.id===target);
  const ids=result?.paragraphs|| (p?[p.id]:section?s.paragraphs.slice(section.start,section.end).map(x=>x.id):[]);
  const first=s?.paragraphs.find(x=>x.id===ids[0]),last=s?.paragraphs.find(x=>x.id===ids.at(-1));
  return <div className="panel-scroll reading-results" onClick={e=>{const href=e.target.closest('a')?.getAttribute('href');if(href?.startsWith('#reading-')){e.preventDefault();const paragraph=s?.paragraphs.find(p=>`#reading-${p.id}`===href);if(paragraph)onLocate(paragraph)}}}>
    <h3>번역·설명</h3>
    {!s&&!error&&<p role="status">범위 확인 중…</p>}{error&&<p role="alert">{error}</p>}
    {!target&&s&&<p>문단 또는 섹션 제목의 번역·설명 버튼을 누르세요.{!s.paragraphs.length&&' 문단 범위를 확인하지 못했습니다. 드래그 선택을 사용해 주세요.'}</p>}
    {target&&<><h4>{section?.title||'문단'}{first&&` · ${first.rects[0].page}–${last.rects.at(-1).page}페이지`}</h4>
      <div className="reading-tabs">{['translate','explain'].map(kind=><button key={kind} aria-pressed={action===kind} onClick={()=>reading.select(target,kind,false)}>{kind==='translate'?'번역':'설명'}</button>)}</div>
      {result&&<><p role="status">{result.complete?'완료':`${result.done} / ${result.total} 처리 완료`}{running?' · 생성 중…':''}</p>
        {running?<button onClick={reading.stop}>중지</button>:!result.complete&&<><p className="muted">문단 {ids.length}개 · AI 사용량이 발생하며, 길면 여러 요청으로 처리됩니다.</p><button className="primary" onClick={()=>reading.select(target,action)}>{result.done?'계속하기':'실행'}</button></>}
        {action==='translate'?(result.results||[]).map(row=>{const paragraph=s.paragraphs.find(p=>p.id===row.id);return <section className="reading-result" key={row.id}><button onClick={()=>onLocate(paragraph)}>PDF에서 보기</button><details><summary>원문</summary><p>{paragraph.text}</p></details><MarkdownText text={row.text}/></section>}):result.text&&<MarkdownText text={result.text}/>}
      </>}
    </>}
  </div>;
}
