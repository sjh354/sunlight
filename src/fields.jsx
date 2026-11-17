import React,{useRef,useState} from 'react';
import {Check,ChevronDown,Folder,Star,Tag,X} from 'lucide-react';
import {folderTree} from './folders.js';
import useOutsideClose from './useOutsideClose.js';

// 같은 별을 다시 누르면 0점으로 되돌린다.
export function StarRating({value=0,onChange,label='별점'}){
  const [hover,setHover]=useState(0),shown=hover||value;
  return <div className="star-rating" role="radiogroup" aria-label={label} onMouseLeave={()=>setHover(0)}>
    {[1,2,3,4,5].map(n=><button type="button" key={n} role="radio" aria-checked={value===n} aria-label={`${n}점`} onMouseEnter={()=>setHover(n)} onClick={()=>onChange(value===n?0:n)}><Star style={{fill:n<=shown?'var(--accent)':'none',color:n<=shown?'var(--accent)':'var(--border-strong)'}}/></button>)}
  </div>;
}

// Enter·쉼표로 태그를 추가하고, 빈 입력에서 Backspace는 마지막 태그를 지운다.
// 칩 글자를 누르면 그 자리에서 고친다: Enter·바깥 클릭으로 확정, Esc로 취소, 비우면 삭제, 이미 있는 이름이면 합친다.
export function TagInput({tags,onChange,placeholder='태그 입력 후 Enter'}){
  const [draft,setDraft]=useState(''),[editing,setEditing]=useState(null),cancel=useRef(false);
  function add(){const t=draft.trim().replace(/,$/,'').trim();setDraft('');if(t&&!tags.includes(t))onChange([...tags,t])}
  function rename(e,old){setEditing(null);if(cancel.current){cancel.current=false;return}const t=e.target.value.trim();if(t===old)return;onChange(t&&!tags.includes(t)?tags.map(x=>x===old?t:x):tags.filter(x=>x!==old))}
  return <div className="tag-input" onClick={e=>e.currentTarget.querySelector('input[aria-label="태그 추가"]').focus()}>
    {tags.map(t=>editing===t?<input key={t} className="tag-edit" aria-label={`${t} 태그 고치기`} defaultValue={t} size={Math.max(4,t.length)} autoFocus onClick={e=>e.stopPropagation()} onBlur={e=>rename(e,t)}
      onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}else if(e.key==='Escape'){cancel.current=true;e.currentTarget.blur()}}}/>
      :<span className="tag-chip" key={t}><button type="button" className="tag-text" aria-label={`${t} 태그 고치기`} onClick={e=>{e.stopPropagation();setEditing(t)}}>{t}</button><button type="button" aria-label={`${t} 태그 삭제`} onClick={()=>onChange(tags.filter(x=>x!==t))}><X/></button></span>)}
    <input aria-label="태그 추가" value={draft} placeholder={tags.length?'':placeholder} onChange={e=>setDraft(e.target.value)} onBlur={add}
      onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter'||e.key===','){e.preventDefault();add()}else if(e.key==='Backspace'&&!draft&&tags.length)onChange(tags.slice(0,-1))}}/>
  </div>;
}

// 열고 닫기, 바깥 포커스 이동·Escape로 닫기를 공유하는 메뉴 틀.
function Menu({className,trigger,label,children}){
  const [open,setOpen]=useState(false),box=useOutsideClose(open,()=>setOpen(false));
  return <div className={'dropdown '+className} ref={box} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}} onKeyDown={e=>{if(e.key==='Escape')setOpen(false)}}>
    <button type="button" className="dropdown-trigger" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={()=>setOpen(!open)}>{trigger}<ChevronDown className="dropdown-chevron"/></button>
    {open&&<div className="menu" role="menu">{children(()=>setOpen(false))}</div>}
  </div>;
}

// 네이티브 select 대신 쓰는 단일 선택 메뉴. options: [{value,label,short?}], icon은 고른 값 앞에 붙는다.
// short가 있으면 닫힌 칸에는 short를 보이고 label은 도움말로 보인다(폴더 경로처럼 길어 잘리는 값).
export function Dropdown({label,value,options,onChange,className='',icon=null}){
  const current=options.find(o=>o.value===value);
  return <Menu className={className} label={`${label}: ${current?.text||current?.label}`} trigger={<>{icon}<span className="dropdown-label" title={current?.short?current.label:undefined}>{current?.short??current?.label}</span></>}>{close=>options.map(o=><button type="button" key={o.value} role="menuitemradio" aria-checked={o.value===value} onClick={()=>{close();if(o.value!==value)onChange(o.value)}}>{o.label}</button>)}</Menu>;
}

const starsAtLeast=n=><span className="stars-at-least">≥ <Star/> × {n}</span>;
// 별점 필터: 0점(전체)부터 5점까지 "≥ ★ × n"으로 보인다.
export function RatingFilter({value,onChange}){
  return <Dropdown className="filter" label="별점 필터" value={value} onChange={onChange} options={[0,1,2,3,4,5].map(n=>({value:n,label:starsAtLeast(n),text:n?`${n}점 이상`:'전체'}))}/>;
}

// 여러 값을 고르는 필터: 고른 값 중 하나라도 해당하면 보인다. 고른 값은 칩으로 보인다. options: [{value,label}]
export function ChipFilter({icon,name,options,selected,onChange}){
  const toggle=v=>onChange(selected.includes(v)?selected.filter(x=>x!==v):[...selected,v]),label=v=>options.find(o=>o.value===v)?.label??v;
  return <div className="filter tag-filter" onClick={e=>{if(!e.target.closest('button,.menu'))e.currentTarget.querySelector('.dropdown-trigger').click()}}>{icon}
    {selected.map(v=><span className="tag-chip" key={v}>{label(v)}<button type="button" aria-label={`${label(v)} ${name} 필터 해제`} onClick={()=>toggle(v)}><X/></button></span>)}
    <Menu className="" label={`${name}로 필터${selected.length?`: ${selected.map(label).join(', ')}`:''}`} trigger={!selected.length&&name}>{()=>options.length?<>{options.map(o=><button type="button" key={o.value} role="menuitemcheckbox" aria-checked={selected.includes(o.value)} onClick={()=>toggle(o.value)}><Check className="check" style={{visibility:selected.includes(o.value)?'visible':'hidden'}}/>{o.label}</button>)}{selected.length>0&&<button type="button" className="menu-clear" onClick={()=>onChange([])}>선택 해제</button>}</>:<p className="menu-empty">{name}가 없습니다.</p>}</Menu>
  </div>;
}

export function TagFilter({tags,selected,onChange}){
  return <ChipFilter icon={<Tag/>} name="태그" options={tags.map(t=>({value:t,label:t}))} selected={selected} onChange={onChange}/>;
}

export function FolderFilter({folders,selected,onChange}){
  return <ChipFilter icon={<Folder/>} name="폴더" options={folderTree(folders).map(f=>({value:f.id,label:f.path}))} selected={selected} onChange={onChange}/>;
}
