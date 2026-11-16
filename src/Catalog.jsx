import React, {useState} from 'react';

// Lists one direction of a work's citations from the shared registry.
function ReferenceList({api,path}) {
  const [items,setItems]=useState([]),[offset,setOffset]=useState(0),[more,setMore]=useState(true),[error,setError]=useState(''),[direction,setDirection]=useState('outgoing');
  async function load(dir=direction,start=offset){try{const result=await api(`${path}?direction=${dir}&offset=${start}`);setItems(old=>start?[...old,...result.items]:result.items);setOffset(start+result.items.length);setMore(result.more)}catch(e){setError(e.message)}}
  function change(value){setDirection(value);setItems([]);setOffset(0);setMore(true);setError('');load(value,0)}
  return <><button onClick={()=>change('outgoing')}>참고 문헌</button><button onClick={()=>change('incoming')}>피인용 논문</button>{items.map((item,i)=><div className="citation-card" key={item.id||item.openalex_id||i}><a href={item.openalex_id} target="_blank" rel="noopener noreferrer">{item.title||item.openalex_id}{item.citation_count!=null&&` · 피인용 ${item.citation_count}`}</a></div>)}{more&&<button onClick={()=>load()}>{offset?'더 보기':'관계 불러오기'}</button>}{error&&<p role="alert">{error}</p>}</>;
}

export function CatalogSearch({api,json,navigate,onPlace,onAdded}) {
  const [query,setQuery]=useState(''),[items,setItems]=useState([]),[error,setError]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState(null);
  async function search(event){event.preventDefault();setError('');setStatus('');setSelected(null);try{setItems(await api(`/api/catalog?q=${encodeURIComponent(query)}`))}catch(e){setError(e.message)}}
  async function importPdf(item){setBusy(true);setError('');try{const paper=await api('/api/import/arxiv',json('POST',{id:item.arxiv_id}));await onPlace?.(paper.id);navigate(`/paper/${paper.id}`,{state:{imported:true}})}catch(e){setError(e.message)}finally{setBusy(false)}}
  async function addReading(item){setBusy(true);setError('');try{const paper=await api('/api/reading-list',json('POST',{workId:item.id}));await onPlace?.(paper.id);setItems(old=>old.map(x=>x.id===item.id?{...x,in_library:true,in_reading_list:true}:x));setStatus(`읽을 목록에 추가했습니다: ${item.title}`);onAdded?.()}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <section><form className="import-box" onSubmit={search}><label htmlFor="catalog-search">공용 논문 검색</label><div><input id="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} minLength={2} required/><button>검색</button></div></form>
    {error&&<p role="alert">{error}</p>}{status&&<p role="status">{status}</p>}
    {items.map(item=><div className="citation-card" key={item.id}><a href={item.openalex_id} target="_blank" rel="noopener noreferrer">{item.title} · 피인용 {item.citation_count}</a>
      {item.in_reading_list?<span className="muted">읽을 목록에 있음</span>:<button disabled={busy} onClick={()=>addReading(item)}>읽을 목록에 추가</button>}
      {item.arxiv_id&&<button disabled={busy} onClick={()=>importPdf(item)}>arXiv에서 PDF 가져오기</button>}
      <button onClick={()=>setSelected(selected?.id===item.id?null:item)}>인용 관계</button>
      {selected?.id===item.id&&<ReferenceList key={item.id} api={api} path={`/api/works/${item.id}/references`}/>}</div>)}
  </section>;
}

export function CatalogReferences({api,id}) {
  return <section><h4>공용 인용 관계</h4><ReferenceList api={api} path={`/api/papers/${id}/catalog-references`}/></section>;
}
