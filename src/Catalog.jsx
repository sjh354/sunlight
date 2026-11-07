import React, {useState} from 'react';

export function CatalogSearch({api,json,navigate}) {
  const [query,setQuery]=useState(''),[items,setItems]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function search(event){event.preventDefault();setError('');try{setItems(await api(`/api/catalog?q=${encodeURIComponent(query)}`))}catch(e){setError(e.message)}}
  async function open(id){setBusy(true);setError('');try{const paper=await api('/api/import/arxiv',json('POST',{id}));navigate(`/paper/${paper.id}`)}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <section><form className="import-box" onSubmit={search}><label htmlFor="catalog-search">공용 논문 검색</label><div><input id="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} minLength={2} required/><button>검색</button></div></form>
    {error&&<p role="alert">{error}</p>}{items.map(item=><div className="citation-card" key={item.openalex_id}><button disabled={busy} onClick={()=>open(item.arxiv_id)}>{item.title} · 피인용 {item.citation_count}</button></div>)}
  </section>;
}

export function CatalogReferences({api,id}) {
  const [items,setItems]=useState([]),[offset,setOffset]=useState(0),[more,setMore]=useState(true),[error,setError]=useState(''),[direction,setDirection]=useState('outgoing');
  async function load(){try{const result=await api(`/api/papers/${id}/catalog-references?direction=${direction}&offset=${offset}`);setItems(old=>[...old,...result.items]);setOffset(offset+result.items.length);setMore(result.more)}catch(e){setError(e.message)}}
  function change(value){setDirection(value);setItems([]);setOffset(0);setMore(true);setError('')}
  return <section><h4>공용 인용 관계</h4><button onClick={()=>change('outgoing')}>참고 문헌</button><button onClick={()=>change('incoming')}>피인용 논문</button>{items.map(item=><div className="citation-card" key={item.cited_id}><a href={item.cited_id} target="_blank" rel="noopener noreferrer">{item.title||item.cited_id}</a></div>)}{more&&<button onClick={load}>{offset?'더 보기':'관계 불러오기'}</button>}{error&&<p role="alert">{error}</p>}</section>;
}
