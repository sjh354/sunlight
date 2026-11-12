import React,{useState} from 'react';
import {Star,X} from 'lucide-react';

// 같은 별을 다시 누르면 0점으로 되돌린다.
export function StarRating({value=0,onChange,label='별점'}){
  const [hover,setHover]=useState(0),shown=hover||value;
  return <div className="star-rating" role="radiogroup" aria-label={label} onMouseLeave={()=>setHover(0)}>
    {[1,2,3,4,5].map(n=><button type="button" key={n} role="radio" aria-checked={value===n} aria-label={`${n}점`} onMouseEnter={()=>setHover(n)} onClick={()=>onChange(value===n?0:n)}><Star style={{fill:n<=shown?'var(--accent)':'none',color:n<=shown?'var(--accent)':'var(--border-strong)'}}/></button>)}
  </div>;
}

// Enter·쉼표로 태그를 추가하고, 빈 입력에서 Backspace는 마지막 태그를 지운다.
export function TagInput({tags,onChange,placeholder='태그 입력 후 Enter'}){
  const [draft,setDraft]=useState('');
  function add(){const t=draft.trim().replace(/,$/,'').trim();setDraft('');if(t&&!tags.includes(t))onChange([...tags,t])}
  return <div className="tag-input" onClick={e=>e.currentTarget.querySelector('input').focus()}>
    {tags.map(t=><span className="tag-chip" key={t}>{t}<button type="button" aria-label={`${t} 태그 삭제`} onClick={()=>onChange(tags.filter(x=>x!==t))}><X/></button></span>)}
    <input aria-label="태그 추가" value={draft} placeholder={tags.length?'':placeholder} onChange={e=>setDraft(e.target.value)} onBlur={add}
      onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter'||e.key===','){e.preventDefault();add()}else if(e.key==='Backspace'&&!draft&&tags.length)onChange(tags.slice(0,-1))}}/>
  </div>;
}
