import React, {useEffect,useRef} from 'react';
import { shouldTranslate } from '../shared/layout.js';

export function collectLayoutFragments(pageElement) {
  const page=pageElement.getBoundingClientRect();
  if(!page.width||!page.height)return [];
  const fragments=[];
  for(const span of pageElement.querySelectorAll('.textLayer span[role="presentation"]')){
    const text=span.textContent.trim();
    const rotate=span.style.getPropertyValue('--rotate');
    if(!shouldTranslate(text)||text.length>1000||(rotate&&rotate!=='0deg'))continue;
    const rect=span.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0||rect.left<page.left-1||rect.top<page.top-1||rect.right>page.right+1||rect.bottom>page.bottom+1)continue;
    fragments.push({id:`s${fragments.length}`,text,rect:{x:(rect.left-page.left)/page.width,y:(rect.top-page.top)/page.height,w:rect.width/page.width,h:rect.height/page.height}});
  }
  return fragments;
}

function Fragment({fragment,height}) {
  const box=useRef(),text=useRef();
  useEffect(()=>{
    const fit=()=>{if(!box.current||!text.current)return;const available=box.current.clientWidth;const needed=text.current.scrollWidth;text.current.style.transform=`scaleX(${needed?Math.min(1,available/needed):1})`};
    fit();const observer=new ResizeObserver(fit);observer.observe(box.current);return()=>observer.disconnect();
  },[fragment.translated,height]);
  const r=fragment.rect;
  return <div className="translated-fragment" style={{left:`calc(${r.x*100}% - 1px)`,top:`calc(${r.y*100}% - 1px)`,width:`calc(${r.w*100}% + 2px)`,height:`calc(${r.h*100}% + 2px)`,fontSize:`${Math.max(1,r.h*height*.86)}px`}} ref={box}><span ref={text}>{fragment.translated.replace(/\s+/g,' ')}</span></div>;
}

export function LayoutTranslation({layout,height}) {
  if(!layout?.visible||layout.demo)return null;
  return <div className="layout-translation" aria-hidden="true">{layout.fragments.map(fragment=><Fragment key={fragment.id} fragment={fragment} height={height}/>)}</div>;
}
