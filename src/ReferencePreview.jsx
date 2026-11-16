import React from 'react';
import {linkedReference} from './Citations.jsx';

// 인용 미리보기: 큰 제목(원문 주소 링크), 한 줄 저자, 초록 순서. 초록을 찾지 못하면 그 사실만 알리고,
// 제목이나 저자를 읽지 못했을 때만 참고 문헌 원문을 링크와 함께 보인다(원문에 제목·저자가 다시 들어 있어 겹치므로).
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
