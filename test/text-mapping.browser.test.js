import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';

function fixturePdf() {
  const streams=['BT /F1 18 Tf 72 720 Td (Repeated words) Tj 0 -35 Td (Repeated words) Tj ET','BT /F1 18 Tf 72 720 Td (Another page) Tj ET'];
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'];
  streams.forEach((stream,i)=>{objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents ${4+i*2} 0 R >>`,`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)});
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf='%PDF-1.4\n';const offsets=[];
  objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${object}\nendobj\n`});
  const start=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf);
}

test('PDF and text views keep confirmed selections on the same page and position',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});
  await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});
  const highlights=[],annotations=[],posts=[];let serial=0,aiRequests=0;
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
    if(path==='/api/ai')aiRequests++;
    const type=path.includes('annotations')?'annotations':'highlights',rows=type==='annotations'?annotations:highlights;
    if(path.endsWith('/batch')){
      const data=route.request().postDataJSON();posts.push(data);
      const created=data.groups.map(group=>({...group,id:String(++serial),rects:JSON.stringify(group.rects),...(type==='annotations'?{body:data.body}:{color:data.color})}));rows.push(...created);return route.fulfill({json:created});
    }
    if(path.startsWith('/api/highlights/')&&method==='PATCH'){
      const row=highlights.find(x=>x.id===path.split('/').pop());row.color=route.request().postDataJSON().color;return route.fulfill({json:row});
    }
    if((path.startsWith('/api/highlights/')||path.startsWith('/api/annotations/'))&&method==='DELETE'){
      const index=rows.findIndex(x=>x.id===path.split('/').pop());if(index>=0)rows.splice(index,1);return route.fulfill({status:204});
    }
    const paper={id:'1',title:'Fixture',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
    const data=path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1'?paper:path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:path.endsWith('/highlights')?highlights:path.endsWith('/annotations')?annotations:[];
    return route.fulfill({json:data});
  });
  const url=`http://127.0.0.1:${server.httpServer.address().port}/paper/1`;
  await page.goto(url);await page.locator('#page-1 .textLayer span').first().waitFor();
  await page.getByRole('button',{name:'텍스트 보기'}).click();await page.locator('.text-content').nth(1).waitFor();
  const selectText=async (first,last=first,start=0,end=null)=>page.evaluate(({first,last,start,end})=>{
    const spans=[...document.querySelectorAll('.text-content [data-text-index]')];
    const a=spans[first].firstChild.firstChild,b=spans[last].firstChild.firstChild,r=document.createRange();
    r.setStart(a,start);r.setEnd(b,end??b.length);getSelection().removeAllRanges();getSelection().addRange(r);b.parentElement.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  },{first,last,start,end});
  // Equal phrases are distinguished by the source text layer, including across pages.
  await selectText(1,2);await page.getByRole('button',{name:'하이라이트 H'}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.text-content span[style*="background"]').length===2);
  assert.deepEqual(posts[0].groups.map(g=>[g.page,g.text]),[[1,'Repeated words'],[2,'Another page']]);
  assert.equal(aiRequests,0);
  const firstMarks=await page.locator('.text-content').first().locator('[data-text-index]').evaluateAll(nodes=>nodes.map(n=>Boolean(n.querySelector('[style*="background"]'))));
  assert.deepEqual(firstMarks,[false,true]);
  const sourceRect=posts[0].groups[0].rects[0];
  await page.getByRole('button',{name:'원본 PDF',exact:true}).click();await page.locator('#page-1 .textLayer span').nth(1).waitFor();
  const originalRect=await page.evaluate(()=>{const box=document.querySelector('#page-1 .page').getBoundingClientRect(),range=document.createRange();range.selectNodeContents(document.querySelectorAll('#page-1 .textLayer span')[1]);const r=range.getBoundingClientRect();return {x:(r.x-box.x)/box.width,y:(r.y-box.y)/box.height,w:r.width/box.width,h:r.height/box.height}});
  for(const key of ['x','y','w','h'])assert.ok(Math.abs(sourceRect[key]-originalRect[key])<.003,`${key} differs`);
  // Zoom and rotation-like viewport changes preserve the original position.
  const oldSpan=await page.locator('#page-1 .textLayer span').first().elementHandle();
  await page.getByRole('button',{name:'확대',exact:true}).click();
  await page.waitForFunction(span=>!span.isConnected,oldSpan);
  await page.locator('#page-1 .textLayer span').nth(1).waitFor();
  await page.setViewportSize({width:844,height:390});
  await page.waitForFunction(()=>document.querySelector('#page-1 .highlight')&&document.querySelectorAll('#page-1 .textLayer span').length>1);
  const overlap=await page.evaluate(()=>{const span=document.querySelectorAll('#page-1 .textLayer span')[1],mark=document.querySelector('#page-1 .highlight'),r=document.createRange();r.selectNodeContents(span);const a=r.getBoundingClientRect(),b=mark.getBoundingClientRect();return Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))/a.width});
  assert.ok(overlap>.98,'zoomed original mark must cover the intended occurrence');
  await page.setViewportSize({width:390,height:844});
  // A mark created in the original view maps back to the first occurrence only.
  await page.evaluate(()=>{const el=document.querySelector('#page-1 .textLayer span'),range=document.createRange();range.setStart(el.firstChild,0);range.setEnd(el.firstChild,8);getSelection().removeAllRanges();getSelection().addRange(range);el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}))});
  await page.getByRole('button',{name:'하이라이트 H'}).click();await page.waitForFunction(()=>document.querySelectorAll('#page-1 .highlight').length===2);
  await page.getByRole('button',{name:'텍스트 보기'}).click();await page.locator('.text-content').first().waitFor();
  assert.equal(await page.locator('.text-content').first().locator('[data-text-index]').first().locator('[style*="background"]').innerText(),'Repeated');
  // Changing and removing a saved mark updates the same text display.
  await page.getByRole('button',{name:'하이라이트',exact:true}).last().click();
  const card=page.locator('.highlight-card').filter({hasText:'Repeated words'}).first();
  await card.getByLabel('하이라이트 색상').selectOption('blue');
  await page.waitForFunction(()=>document.querySelector('.text-content [data-text-index="1"] [style*="130, 185, 255"]'));
  await card.getByRole('button',{name:'삭제'}).click();
  await page.waitForFunction(()=>!document.querySelector('.text-content [data-text-index="1"] [style*="background"]'));
  // Text annotations can be viewed and removed in the same location.
  await selectText(0,0,0,8);await page.getByRole('button',{name:'주석 C'}).click();await page.locator('.dialog textarea').fill('주석 내용');await page.getByRole('button',{name:'저장',exact:true}).click();
  await page.locator('.text-annotation').first().waitFor();assert.equal(await page.locator('.text-annotation').first().innerText(),'Repeated');
  await page.getByRole('button',{name:'원본 PDF',exact:true}).click();await page.locator('#page-1 .annotation-marker').waitFor();
  await page.getByRole('button',{name:'텍스트 보기'}).click();await page.locator('.text-annotation').first().waitFor();
  await page.locator('.text-annotation').first().click();assert.match(await page.locator('.result-popup').innerText(),/주석 내용/);await page.locator('.result-popup button').click();
  await page.locator('.highlight-card').filter({hasText:'주석 내용'}).getByRole('button',{name:'삭제'}).click();await page.waitForFunction(()=>!document.querySelector('.text-annotation'));
  // Two identical source fragments at the same coordinates are ambiguous.
  await page.evaluate(()=>{const spans=document.querySelectorAll('div[aria-hidden="true"] .textLayer')[0].querySelectorAll('span');spans[1].dataset.oldTop=spans[1].style.top;spans[1].style.top=spans[0].style.top});
  let previous=posts.length;await selectText(0);await page.getByRole('button',{name:'하이라이트 H'}).click();
  assert.match(await page.getByRole('alert').innerText(),/원본 위치를 확인할 수 없습니다/);assert.equal(posts.length,previous);
  await page.getByRole('alert').getByRole('button').click();
  await page.evaluate(()=>{const span=document.querySelectorAll('div[aria-hidden="true"] .textLayer')[0].querySelectorAll('span')[1];span.style.top=span.dataset.oldTop});
  // A multi-page selection is rejected as a whole if one page loses its source mapping.
  await page.evaluate(()=>{document.querySelectorAll('div[aria-hidden="true"] .textLayer')[1].querySelector('span').textContent='changed'});
  let count=posts.length;await selectText(1,2);await page.getByRole('button',{name:'하이라이트 H'}).click();
  assert.match(await page.getByRole('alert').innerText(),/원본 위치를 확인할 수 없습니다/);assert.equal(posts.length,count);
  await page.getByRole('alert').getByRole('button').click();
  // If the source cannot be verified, no write is sent even via the keyboard shortcut.
  await page.evaluate(()=>{document.querySelector('div[aria-hidden="true"] .textLayer span').textContent='changed'});
  const before=posts.length;await selectText(0,0,0,8);await page.keyboard.press('c');
  assert.match(await page.getByRole('alert').innerText(),/원본 위치를 확인할 수 없습니다/);assert.equal(posts.length,before);
});
