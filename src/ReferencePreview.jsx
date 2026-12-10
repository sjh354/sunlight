import React from 'react';
import {linkedReference} from './Citations.jsx';

export default function ReferencePreview({reference:r}){
  const title=r.title||'제목을 찾지 못했습니다';
  const authors=r.authors?.length?r.authors.join(', ')+(r.etAl?', et al.':''):'';
  return <div className="reference-preview">
    {r.url?<a className="reference-title" href={r.url} target="_blank" rel="noopener noreferrer">{title}</a>:<p className="reference-title">{title}</p>}
    {authors&&<p className="reference-authors" title={authors}>{authors}</p>}
    {r.loading?<p className="muted">초록을 불러오는 중…</p>
      :r.abstract?<p className="reference-abstract">{r.abstract}</p>
      :<><p className="muted">초록을 찾지 못했습니다.</p>{!(r.title&&authors)&&<p className="reference-source">{linkedReference(r.text)}</p>}</>}
  </div>;
}
