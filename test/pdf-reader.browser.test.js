import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';

function fixturePdf(streams=['BT /F1 18 Tf 72 720 Td (Repeated words) Tj 0 -35 Td (Repeated words) Tj ET 80 460 200 140 re S BT /F1 12 Tf 80 430 Td (Figure 1: Experimental results) Tj ET','BT /F1 18 Tf 72 720 Td (Another page) Tj ET']) {
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'];
  streams.forEach((stream,i)=>{objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents ${4+i*2} 0 R >>`,`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)});
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf='%PDF-1.4\n';const offsets=[];
  objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${object}\nendobj\n`});
  const start=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf);
}

test('PDF selection saves and displays highlights and annotations',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});
  await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});
  const highlights=[],annotations=[],posts=[],translations=[];let serial=0,aiRequests=0,imageRequests=0;
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
    if(path==='/api/ai')aiRequests++;if(path.endsWith('/layout-translation')){translations.push(route.request().postDataJSON().page);return route.fulfill({json:{translations:[]}})}if(path==='/api/image-explanation'){imageRequests++;return route.fulfill({json:{text:'생성된 그림 설명'}})}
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
  await page.locator('#page-1 .figure-area').waitFor();
  await page.locator('#page-1 .figure-area').evaluate(el=>{const r=el.getBoundingClientRect(),target=el.parentElement.querySelector('.textLayer'),t=new Touch({identifier:1,target,clientX:r.left+r.width/2,clientY:r.top+r.height/2});target.dispatchEvent(new TouchEvent('touchstart',{touches:[t],bubbles:true}));});
  await page.getByText('생성된 그림 설명',{exact:true}).waitFor();assert.equal(imageRequests,1);
  await page.locator('.result-popup button').click();
  await page.getByRole('button',{name:'AI와 함께'}).click();assert.equal(await page.locator('.assistant-panel').count(),1);
  await page.getByRole('button',{name:'AI와 함께'}).click();assert.equal(await page.locator('.assistant-panel').count(),0);
  assert.equal(await page.getByRole('button',{name:'번역과 도구'}).count(),0);
  assert.equal(await page.getByRole('button',{name:'우측 사이드바 열기'}).isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'텍스트 보기'}).count(),0);
  await page.locator('#page-2 .textLayer span').first().waitFor();
  const selectPdf=async (startPage,startIndex,endPage=startPage,endIndex=startIndex)=>page.evaluate(({startPage,startIndex,endPage,endIndex})=>{
    const a=document.querySelectorAll(`#page-${startPage} .textLayer span`)[startIndex].firstChild;
    const b=document.querySelectorAll(`#page-${endPage} .textLayer span`)[endIndex].firstChild;
    const range=document.createRange();range.setStart(a,0);range.setEnd(b,b.length);
    getSelection().removeAllRanges();getSelection().addRange(range);b.parentElement.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  },{startPage,startIndex,endPage,endIndex});
  await selectPdf(1,1,2,0);await page.getByRole('button',{name:'하이라이트 H'}).click();
  await page.waitForFunction(()=>document.querySelector('#page-1 .highlight')&&document.querySelector('#page-2 .highlight'));
  assert.equal(await page.locator('#page-1 .highlight-group').count(),1);
  await page.locator('#page-1 .page-translate').click();await page.waitForFunction(()=>document.querySelector('#page-1 .page-translate.on'));assert.deepEqual(translations,[1]);
  await page.locator('#page-1 .page-translate').click();assert.equal(await page.locator('#page-1 .page-translate.on').count(),0);assert.deepEqual(translations,[1]);
  await page.getByRole('button',{name:'전체 페이지 번역'}).click();await page.waitForFunction(()=>document.querySelector('#page-2 .page-translate.on'));assert.deepEqual(translations.sort(),[1,2]);
  await page.getByRole('button',{name:'전체 번역 끄기'}).click();assert.equal(await page.locator('.page-translate.on').count(),0);
  assert.deepEqual(posts[0].groups.map(g=>[g.page,g.text]),[[1,'Repeated wordsFigure 1: Experimental results'],[2,'Another page']]);
  assert.equal(aiRequests,0);
  const overlap=await page.evaluate(()=>{const span=document.querySelectorAll('#page-1 .textLayer span')[1],mark=document.querySelector('#page-1 .highlight'),r=document.createRange();r.selectNodeContents(span);const a=r.getBoundingClientRect(),b=mark.getBoundingClientRect();return Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))/a.width});
  assert.ok(overlap>.98);
  await page.getByRole('button',{name:'확대',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#page-1 .highlight')&&document.querySelectorAll('#page-1 .textLayer span').length>1);
  await page.setViewportSize({width:844,height:390});
  await page.waitForFunction(()=>{const slot=document.querySelector('#page-1'),layer=slot.querySelector('.textLayer');return layer&&Math.abs(Number(layer.style.getPropertyValue('--scale-factor'))-slot.getBoundingClientRect().width/612)<.01&&layer.querySelectorAll('span').length>=2});
  await selectPdf(1,0);await page.getByRole('button',{name:'주석 C'}).click();
  await page.locator('.dialog textarea').fill('주석 내용');await page.getByRole('button',{name:'저장',exact:true}).click();
  await page.locator('#page-1 .annotation-marker').waitFor();
  await page.locator('#page-1 .annotation-marker').click();assert.match(await page.locator('.result-popup').innerText(),/주석 내용/);
  await page.setViewportSize({width:390,height:844});await page.locator('.scale-label').click();await page.getByRole('menuitemradio',{name:'자동 (폭 맞춤)'}).click();assert.equal(await page.getByRole('menu').count(),0);await page.locator('#page-1').scrollIntoViewIfNeeded();
  const oldWidth=await page.locator('#page-1').evaluate(el=>el.getBoundingClientRect().width);
  await page.locator('.pdf-scroll').evaluate(el=>{
    const r=el.getBoundingClientRect(),x=r.left+80,y=r.top+80;
    const touch=(id,cx)=>new Touch({identifier:id,target:el,clientX:cx,clientY:y});
    el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[touch(1,x),touch(2,x+80)]}));
    el.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[touch(1,x-30),touch(2,x+110)]}));
    el.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[touch(1,x-30),touch(2,x+110)]}));
  });
  await page.waitForFunction(width=>document.querySelector('#page-1').getBoundingClientRect().width>width*1.3,oldWidth);
  await page.waitForFunction(()=>{const slot=document.querySelector('#page-1'),layer=slot.querySelector('.textLayer');return layer&&Math.abs(Number(layer.style.getPropertyValue('--scale-factor'))-slot.getBoundingClientRect().width/612)<.01&&layer.querySelectorAll('span').length>=2});
  const pinchWidth=await page.locator('#page-1').evaluate(el=>el.getBoundingClientRect().width);
  await page.locator('.pdf-scroll').evaluate(el=>{const r=el.getBoundingClientRect(),t=new Touch({identifier:1,target:el,clientX:r.left+80,clientY:r.top+80});for(let i=0;i<2;i++){el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[t]}));el.dispatchEvent(new TouchEvent('touchend',{bubbles:true,cancelable:true,touches:[],changedTouches:[t]}))}});
  await page.waitForFunction(width=>document.querySelector('#page-1').getBoundingClientRect().width>width*1.5,pinchWidth);
  await page.waitForFunction(()=>{const slot=document.querySelector('#page-1'),layer=slot.querySelector('.textLayer');return layer&&Math.abs(Number(layer.style.getPropertyValue('--scale-factor'))-slot.getBoundingClientRect().width/612)<.01&&layer.querySelectorAll('span').length>=2});




});

test('library title alone opens PDF while the rest of its row opens details',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const paper={id:'1',title:'A short title',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
  await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers'?[paper]:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);const cell=page.locator('td').first();await cell.waitFor();
  const rect=await cell.boundingBox();await page.mouse.click(rect.x+rect.width-8,rect.y+rect.height/2);
  await page.getByRole('heading',{name:'논문 정보'}).waitFor();assert.equal(new URL(page.url()).pathname,'/');
  await page.getByRole('link',{name:'A short title'}).click();assert.equal(new URL(page.url()).pathname,'/paper/1');
});

test('web capture translation shows a long page only after every batch succeeds',async t=>{
 const stream=Array.from({length:320},(_,i)=>`BT /F1 8 Tf ${20+(i%8)*72} ${760-Math.floor(i/8)*18} Td (Word${i}) Tj ET`).join('\n');
 const pdf=fixturePdf([stream,'BT /F1 12 Tf 72 720 Td (Other page) Tj ET']);
 const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
 const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1200,height:900}});const batches=[];let fail=true;
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/file'))return route.fulfill({body:pdf,contentType:'application/pdf'});
  if(path.endsWith('/layout-translation')){const req=route.request().postDataJSON();batches.push(req.segments.length);return route.fulfill({json:{demo:false,complete:!(fail&&batches.length===2),translations:req.segments.map(x=>({id:x.id,text:'번역 '+x.text}))}})}
  const paper={id:'1',title:'Web',has_pdf:true,webCapture:{url:'https://example.com/',siteName:'Example',capturedAt:'2026-11-12T12:00:00Z'},rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
  const data=path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1'?paper:path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:[];return route.fulfill({json:data});
 });
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);await page.locator('#page-1 .textLayer span').first().waitFor();
 await page.locator('#page-1 .page-translate').click();await page.getByRole('alert').waitFor();assert.deepEqual(batches,[300,20]);assert.equal(await page.locator('#page-1 .translated-fragment').count(),0);
 fail=false;await page.locator('#page-1 .page-translate').click();await page.waitForFunction(()=>document.querySelectorAll('#page-1 .translated-fragment').length===320);assert.deepEqual(batches,[300,20,300,20]);
 assert.equal(await page.getByRole('button',{name:'인용 관계'}).count(),0);
});
