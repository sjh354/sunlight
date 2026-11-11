import * as pdfjs from 'pdfjs-dist';

// Keep the same PDF.js text layer used by the original reader for coordinate measurements.
export async function prepareTextPages(pdf) {
  const root=document.createElement('div');
  root.setAttribute('aria-hidden','true');
  Object.assign(root.style,{position:'fixed',left:'-100000px',top:'0',opacity:'0',pointerEvents:'none'});
  document.body.append(root);
  const pages=[];
  try {
    for(let number=1;number<=pdf.numPages;number++) {
      const page=await pdf.getPage(number), viewport=page.getViewport({scale:1}), content=await page.getTextContent();
      const box=document.createElement('div'), layer=document.createElement('div');
      box.className='page'; layer.className='textLayer';
      Object.assign(box.style,{width:`${viewport.width}px`,height:`${viewport.height}px`});
      Object.assign(layer.style,{width:`${viewport.width}px`,height:`${viewport.height}px`});
      layer.style.setProperty('--scale-factor',viewport.scale);
      layer.style.setProperty('--total-scale-factor',viewport.scale*viewport.userUnit);
      box.append(layer);root.append(box);
      const task=new pdfjs.TextLayer({textContentSource:content,container:layer,viewport});
      await task.render();
      const items=content.items.filter(item=>typeof item.str==='string');
      pages.push({number,box,items:items.map((item,i)=>({text:item.str,eol:item.hasEOL,source:task.textDivs[i]}))});
    }
    return {root,pages};
  } catch(error) {root.remove();throw error}
}

const compact=text=>text.replace(/\s+/gu,'');
function normalizedRect(rect,box) {
  const x=Math.max(box.left,rect.left), y=Math.max(box.top,rect.top);
  const right=Math.min(box.right,rect.right), bottom=Math.min(box.bottom,rect.bottom);
  if(right<=x||bottom<=y)return null;
  return {x:(x-box.left)/box.width,y:(y-box.top)/box.height,w:(right-x)/box.width,h:(bottom-y)/box.height};
}
function offsetWithin(element,node,offset) {
  const range=document.createRange();range.selectNodeContents(element);range.setEnd(node,offset);return range.toString().length;
}

export function collectTextSelection(container,selection,pages) {
  if(!container||!selection||selection.isCollapsed||!selection.rangeCount)return null;
  const range=selection.getRangeAt(0),text=selection.toString().trim();
  if(!text||!container.contains(range.commonAncestorContainer))return null;
  const bounds=range.getBoundingClientRect(), result={text,unmapped:true,x:Math.max(0,Math.min(window.innerWidth-290,bounds.right)),y:Math.max(0,Math.min(window.innerHeight-280,bounds.bottom+8))};
  const startElement=range.startContainer.nodeType===Node.ELEMENT_NODE?range.startContainer:range.startContainer.parentElement;
  const endElement=range.endContainer.nodeType===Node.ELEMENT_NODE?range.endContainer:range.endContainer.parentElement;
  if(!startElement?.closest('.text-content')||!endElement?.closest('.text-content'))return result;
  const groups=[];
  for(const section of container.querySelectorAll('.text-page')) {
    const body=section.querySelector('.text-content');
    if(!body||!range.intersectsNode(body))continue;
    const page=pages[Number(section.dataset.page)-1];
    if(!page||!page.box.isConnected)return result;
    const box=page.box.getBoundingClientRect(),rects=[],expected=new Set();let value='';const pageRange=document.createRange();pageRange.selectNodeContents(body);if(range.compareBoundaryPoints(Range.START_TO_START,pageRange)>0)pageRange.setStart(range.startContainer,range.startOffset);if(range.compareBoundaryPoints(Range.END_TO_END,pageRange)<0)pageRange.setEnd(range.endContainer,range.endOffset);const pageText=pageRange.toString().trim();
    if(!box.width||!box.height)return result;
    for(const element of body.querySelectorAll('[data-text-index]')) {
      if(!range.intersectsNode(element))continue;
      const item=page.items[Number(element.dataset.textIndex)],local=document.createRange();
      if(!item||element.textContent!==item.text||!item.source?.isConnected||!item.source.firstChild||item.source.textContent!==item.text)return result;
      local.selectNodeContents(element);
      if(range.compareBoundaryPoints(Range.START_TO_START,local)>0)local.setStart(range.startContainer,range.startOffset);
      if(range.compareBoundaryPoints(Range.END_TO_END,local)<0)local.setEnd(range.endContainer,range.endOffset);
      const selected=local.toString();if(!selected)continue;
      const start=offsetWithin(element,local.startContainer,local.startOffset),end=start+selected.length;
      if(item.text.slice(start,end)!==selected)return result;
      const sourceRange=document.createRange();sourceRange.setStart(item.source.firstChild,start);sourceRange.setEnd(item.source.firstChild,end);
      const found=Array.from(sourceRange.getClientRects(),r=>normalizedRect(r,box)).filter(Boolean);
      if(compact(selected)&&!found.length)return result;
      for(let i=start;i<end;i++)if(!/\s/u.test(item.text[i]))expected.add(`${element.dataset.textIndex}:${i}`);
      value+=selected;rects.push(...found);
    }
    if(compact(value)) {
      if(!rects.length||rects.length>500||compact(value)!==compact(pageText))return result;
      const verified=matchSavedMarks(page,[{text:pageText,rects,color:'yellow'}]),actual=new Set();
      for(let i=0;i<page.items.length;i++)for(let j=0;j<page.items[i].text.length;j++)if(verified[i][j]?.color&&!/\s/u.test(page.items[i].text[j]))actual.add(`${i}:${j}`);
      if(actual.size!==expected.size||[...expected].some(key=>!actual.has(key)))return result;
      groups.push({page:page.number,text:pageText,rects});
    }
  }
  if(!groups.length||groups.length>50)return result;
  return {...result,text:groups.map(g=>g.text).join('\n'),unmapped:false,groups,page:groups[0].page,rects:groups[0].rects};
}

// Display an existing mark only if both its geometry and the selected text agree.
export function matchSavedMarks(page,records) {
  const marks=page.items.map(item=>Array(item.text.length).fill(null));
  const box=page.box.getBoundingClientRect();if(!box.width||!box.height)return marks;
  for(const record of records) {
    let rects;try{rects=typeof record.rects==='string'?JSON.parse(record.rects):record.rects}catch{continue}
    if(!Array.isArray(rects)||!rects.length)continue;
    const matches=[];let matched='';
    for(let i=0;i<page.items.length;i++) {
      const item=page.items[i],span=item.source;if(!span?.isConnected||!span.firstChild||span.textContent!==item.text)continue;
      const b=normalizedRect(span.getBoundingClientRect(),box);
      if(!b||!rects.some(r=>b.x<r.x+r.w&&b.x+b.w>r.x&&b.y<r.y+r.h&&b.y+b.h>r.y))continue;
      for(let j=0;j<item.text.length;j++) {
        const range=document.createRange();range.setStart(span.firstChild,j);range.setEnd(span.firstChild,j+1);
        const c=normalizedRect(range.getBoundingClientRect(),box);if(!c)continue;
        const hit=rects.some(r=>Math.max(0,Math.min(c.x+c.w,r.x+r.w)-Math.max(c.x,r.x))>=c.w*.5&&Math.max(0,Math.min(c.y+c.h,r.y+r.h)-Math.max(c.y,r.y))>=c.h*.5);
        if(hit){matches.push([i,j]);matched+=item.text[j]}
      }
    }
    if(!compact(matched)||compact(matched)!==compact(record.text))continue;
    for(const [i,j] of matches) {
      marks[i][j] ||= {};
      if(record.body!==undefined)marks[i][j].annotation=record;
      else marks[i][j].color=record.color;
    }
  }
  return marks;
}
