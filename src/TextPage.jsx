import React,{useMemo} from 'react';
import {matchSavedMarks} from './textMapping.js';
const emptyMark={};

export default function TextPage({page,highlights,annotations,onAnnotation,onOriginal}) {
  const records=useMemo(()=>[...highlights,...annotations].filter(record=>record.page===page.number),[page,highlights,annotations]);
  const marks=useMemo(()=>matchSavedMarks(page,records),[page,records]);
  return <section className="text-page page-slot" id={`page-${page.number}`} data-page={page.number}>
    <h2>페이지 {page.number} <button onClick={onOriginal}>원본 확인</button></h2>
    {page.items.some(item=>item.text.trim())?<p className="text-content">{page.items.map((item,index)=>{
      if(!item.text)return <React.Fragment key={index}>{item.eol?'\n':' '}</React.Fragment>;
      const chunks=[];let start=0;
      for(let i=1;i<=item.text.length;i++) {
        const previous=marks[index][start]||emptyMark,next=marks[index][i]||emptyMark;
        if(i<item.text.length&&previous.color===next.color&&previous.annotation===next.annotation)continue;
        const annotation=previous.annotation;
        chunks.push(<span key={start} className={annotation?'text-annotation':''} style={previous.color?{background:({yellow:'#ffdd4a75',green:'#7ee2a275',blue:'#82b9ff75',pink:'#f3a4cf75',purple:'#c3a3f775'})[previous.color]}:undefined} {...(annotation?{role:'button',tabIndex:0,'aria-label':'주석 보기',onClick:()=>onAnnotation(annotation),onKeyDown:e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onAnnotation(annotation)}}}:{})}>{item.text.slice(start,i)}</span>);start=i;
      }
      return <React.Fragment key={index}><span data-text-index={index}>{chunks}</span>{item.eol?'\n':' '}</React.Fragment>;
    })}</p>:<p>추출할 수 있는 텍스트가 없습니다. 원본 PDF에서 확인해 주세요.</p>}
  </section>;
}
