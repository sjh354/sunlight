import {readingPdf} from './reading-fixture.js';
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

// 라이브러리 화면이 부르는 /api/library(조건·정렬·페이지)와 /api/folders(바로 든 논문 수 paper_count)를 테스트 데이터로 흉내 낸다.
// 실제 규칙은 server/db/paper-routes.js·library-routes.js에 있고, PostgreSQL 테스트(test/db-library-list.test.js)가 확인한다.
function libraryRoute(route,papers=[],folders=[]){
  const request=route.request(),url=new URL(request.url());
  if(request.method()!=='GET')return null;
  if(url.pathname==='/api/folders')return route.fulfill({json:folders.map(f=>({...f,paper_count:papers.filter(p=>!p.deleted_at&&p.folders.includes(f.id)).length}))});
  if(url.pathname!=='/api/library')return null;
  const q=url.searchParams,view=q.get('view')||'all',search=(q.get('q')||'').toLowerCase(),tags=q.getAll('tag'),rating=Number(q.get('rating')||0);
  const page=Number(q.get('page')||1),pageSize=Number(q.get('pageSize')||20),sort=q.get('sort')||'opened',trash=view==='trash',filtering=Boolean(search||tags.length||rating);
  const match=p=>Boolean(p.deleted_at)===trash&&p.title.toLowerCase().includes(search)&&(!tags.length||p.tags.some(t=>tags.includes(t)))&&p.rating>=rating;
  const folder=!['all','recent','trash'].includes(view);
  const own=p=>view==='recent'?p.in_reading_list:view==='all'?(p.has_pdf||p.in_reading_list)&&(filtering||!p.folders.length):trash||p.folders.includes(view);
  const order={opened:(a,b)=>(b.last_opened_at||'').localeCompare(a.last_opened_at||'')||b.created_at.localeCompare(a.created_at),added:(a,b)=>b.created_at.localeCompare(a.created_at),title:(a,b)=>a.title.toLowerCase().localeCompare(b.title.toLowerCase())}[sort];
  const items=papers.filter(p=>match(p)&&own(p)).sort(order);
  const sub=new Set([view]);if(folder)for(let grew=true;grew;){grew=false;for(const f of folders)if(sub.has(f.parent_id)&&!sub.has(f.id)){sub.add(f.id);grew=true}}
  return route.fulfill({json:{items:items.slice((page-1)*pageSize,page*pageSize),total:items.length,page,pageSize,...(q.get('tags')==='1'?{tags:[...new Set(papers.filter(p=>Boolean(p.deleted_at)===trash).flatMap(p=>p.tags))].sort()}:{}),
    ...(folder?{subtreeTotal:papers.filter(p=>match(p)&&p.folders.some(id=>sub.has(id))).length}:{})}});
}

test('PDF selection saves and displays highlights and annotations',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});
  await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});
  const highlights=[],annotations=[],posts=[],translations=[];let serial=0,aiRequests=0,imageRequests=0,releaseHighlight,releasePdf,failHighlight=false;const highlightGate=new Promise(resolve=>{releaseHighlight=resolve}),pdfGate=new Promise(resolve=>{releasePdf=resolve});
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(path.endsWith('/file')){await pdfGate;return route.fulfill({body:fixturePdf(),contentType:'application/pdf'})}
    if(path==='/api/ai')aiRequests++;if(path.endsWith('/layout-translation')){translations.push(route.request().postDataJSON().page);return route.fulfill({json:{translations:[]}})}if(path==='/api/image-explanation'){imageRequests++;return route.fulfill({json:{text:'생성된 그림 설명'}})}
    const type=path.includes('annotations')?'annotations':'highlights',rows=type==='annotations'?annotations:highlights;
    if(path.endsWith('/batch')){
      const data=route.request().postDataJSON();posts.push(data);
      if(type==='highlights'&&posts.filter(p=>p.color).length===1)await highlightGate;if(type==='highlights'&&failHighlight)return route.fulfill({status:500,json:{error:'저장 실패'}});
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
  await page.goto(url);await page.getByRole('status').filter({hasText:'PDF를 불러오는 중'}).waitFor();releasePdf();await page.locator('#page-1 .textLayer span').first().waitFor();
  await page.locator('#page-1 .figure-area').waitFor();
  const figure=page.locator('#page-1 .figure-explain').first(),toggle=page.getByRole('button',{name:'감지 영역 AI 설명'});
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');assert.equal(await figure.isVisible(),false);
  await page.locator('#page-1 .figure-area').evaluate(el=>{const r=el.getBoundingClientRect(),t=new Touch({identifier:1,target:el,clientX:r.left+r.width/2,clientY:r.top+r.height/2});el.dispatchEvent(new TouchEvent('touchstart',{touches:[t],bubbles:true}))});await page.waitForTimeout(600);assert.equal(imageRequests,0);
  await toggle.click();assert.equal(await figure.isVisible(),true);
  await page.getByRole('button',{name:'필기',exact:true}).click();assert.equal(await figure.count(),0);
  await page.getByRole('button',{name:'필기 닫기'}).click();assert.equal(await figure.isVisible(),true);
  await figure.click();await page.getByText('생성된 그림 설명',{exact:true}).waitFor();assert.equal(imageRequests,1);
  await page.locator('.result-popup button').click();
  await toggle.click();assert.equal(await figure.isVisible(),false);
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
  assert.equal(highlights.length,0);await page.getByRole('button',{name:'하이라이트',exact:true}).click();assert.equal(await page.locator('.note-card .note-delete:disabled').count(),2);releaseHighlight();await page.waitForFunction(()=>document.querySelectorAll('.note-card .note-delete:not(:disabled)').length===2);await page.getByRole('button',{name:'하이라이트',exact:true}).click();
  assert.equal(await page.locator('#page-1 .highlight-group').count(),1);assert.equal(await page.locator('#page-1 .highlight-group').evaluate(el=>getComputedStyle(el).mixBlendMode),'multiply');
  failHighlight=true;await selectPdf(1,0);await page.getByRole('button',{name:'하이라이트 H'}).click();await page.getByRole('alert').waitFor();assert.equal(await page.locator('#page-1 .highlight-group').count(),1);failHighlight=false;await page.getByRole('alert').locator('button').click();
  assert.equal(await page.locator('.page-translate').count(),0);assert.equal(await page.getByRole('button',{name:'전체 페이지 번역'}).count(),0);assert.deepEqual(translations,[]);
  assert.deepEqual(posts[0].groups.map(g=>[g.page,g.text]),[[1,'Repeated wordsFigure 1: Experimental results'],[2,'Another page']]);
  assert.equal(aiRequests,0);
  const overlap=await page.evaluate(()=>{const span=document.querySelectorAll('#page-1 .textLayer span')[1],mark=document.querySelector('#page-1 .highlight'),r=document.createRange();r.selectNodeContents(span);const a=r.getBoundingClientRect(),b=mark.getBoundingClientRect();return Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))/a.width});
  assert.ok(overlap>.98);
  const oldCanvas=await page.locator('#page-1 canvas').first().elementHandle();await page.getByRole('button',{name:'확대',exact:true}).click();
  await page.waitForFunction(old=>document.querySelector('#page-1 canvas')!==old,oldCanvas);assert.ok(await oldCanvas.evaluate(el=>el.width>0&&el.height>0));
  await page.waitForFunction(()=>document.querySelector('#page-1 .highlight')&&document.querySelectorAll('#page-1 .textLayer span').length>1);
  await page.setViewportSize({width:844,height:390});
  await page.waitForFunction(()=>{const slot=document.querySelector('#page-1'),layer=slot.querySelector('.textLayer');return layer&&Math.abs(Number(layer.style.getPropertyValue('--scale-factor'))-slot.getBoundingClientRect().width/612)<.01&&layer.querySelectorAll('span').length>=2});
  await selectPdf(1,0);await page.getByRole('button',{name:'주석 C'}).click();
  await page.locator('.dialog textarea').fill('주석 내용');await page.getByRole('button',{name:'저장',exact:true}).click();
  await page.locator('#page-1 .annotation-marker').waitFor();
  await page.locator('#page-1 .annotation-marker').click();assert.match(await page.locator('.result-popup').innerText(),/주석 내용/);
  await page.setViewportSize({width:390,height:844});await page.locator('.scale-label').click();await page.getByRole('menuitemradio',{name:'자동 (폭 맞춤)'}).click();assert.equal(await page.getByRole('menu').count(),0);await page.locator('#page-1').scrollIntoViewIfNeeded();
  const oldWidth=await page.locator('#page-1').evaluate(el=>el.getBoundingClientRect().width);
  const preview=await page.locator('.pdf-scroll').evaluate(el=>{
    const r=el.getBoundingClientRect(),x=r.left+80,y=r.top+80,slot=el.querySelector('#page-1'),before=slot.getBoundingClientRect();
    const touch=(id,cx)=>new Touch({identifier:id,target:el,clientX:cx,clientY:y});
    el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[touch(1,x),touch(2,x+80)]}));
    el.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[touch(1,x-20),touch(2,x+120)]}));
    const during=slot.getBoundingClientRect(),factor=during.width/before.width,expectedLeft=x+50+(before.left-(x+40))*factor;
    el.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[touch(1,x-20),touch(2,x+120)]}));
    return {factor,error:Math.abs(during.left-expectedLeft)};
  });
  assert.ok(preview.factor>1.7&&preview.error<1,JSON.stringify(preview));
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
  await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;return libraryRoute(route,[paper])||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);const cell=page.locator('td.title-cell').first();await cell.waitFor();
  const rect=await cell.boundingBox();await page.mouse.click(rect.x+rect.width-8,rect.y+rect.height/2);
  await page.getByRole('heading',{name:'논문 정보'}).waitFor();assert.equal(new URL(page.url()).pathname,'/');
  await page.getByRole('link',{name:'A short title'}).click();assert.equal(new URL(page.url()).pathname,'/paper/1');
});

test('a newly imported paper opens on the summary panel even when another panel was last used',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const paper={id:'1',title:'Imported paper',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
  await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
    const listed=libraryRoute(route);if(listed)return listed;
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/me/preferences'?{'reader.panel':'info','reader.open':true}:path==='/api/import/arxiv'||path==='/api/papers/1'?paper:path.endsWith('/summary')?{short_summary:'짧은 요약',summary:'',keywords:[]}:path==='/api/config'?{ai:false}:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  await page.getByRole('button',{name:'논문 추가'}).click();await page.getByRole('menuitem',{name:/arXiv에서 가져오기/}).click();
  await page.getByLabel('arXiv ID 또는 주소').fill('1512.03385');await page.getByRole('button',{name:'가져오기'}).click();
  await page.getByRole('heading',{name:'3줄 요약'}).waitFor();assert.equal(new URL(page.url()).pathname,'/paper/1');
  // The import mark is cleared, so reloading keeps whatever panel the reader chose afterwards.
  await page.getByRole('button',{name:'논문 정보'}).click();await page.reload();
  await page.locator('.assistant-panel h3',{hasText:'논문 정보'}).waitFor();
});

test('summary keywords jump to the sentence that first defines them in the body, not the abstract',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const paper={id:'1',title:'Patch paper',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
  const pdf=fixturePdf(['BT /F1 18 Tf 72 720 Td (Abstract) Tj 0 -30 Td (We present Patch Mixer for images.) Tj ET','BT /F1 18 Tf 72 720 Td (1 Introduction) Tj 0 -30 Td (Earlier models used convolutions.) Tj 0 -190 Td (In this work we introduce the Patch Mixer, a model.) Tj ET']);
  await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/file'))return route.fulfill({body:pdf,contentType:'application/pdf'});
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/me/preferences'?{'reader.panel':'ai','reader.open':true}:path==='/api/papers/1'?paper
      :path.endsWith('/summary')?{short_summary:'**문제** 합성곱 없이 이미지를 다룸\n\n**방법** Patch Mixer를 씀',summary:'#### 방법\n- Patch Mixer는 patch를 섞음',keywords:['Patch Mixer','Unfound term'],keywordAnchors:['In this work we introduce the Patch Mixer, a model','']}
      :path==='/api/config'?{ai:true}:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);
  // 정의 위치를 찾은 키워드만 누를 수 있고, 요약 본문에서도 처음 나온 곳이 버튼이 된다.
  const chip=page.locator('.chips').getByRole('button',{name:'Patch Mixer'});await chip.waitFor();
  assert.equal(await page.locator('.chips').getByRole('button',{name:'Unfound term'}).count(),0);await page.locator('.chips span',{hasText:'Unfound term'}).waitFor();
  assert.equal(await page.locator('.summary-preview .keyword-link',{hasText:'Patch Mixer'}).count(),2);
  // 초록(1쪽)이 아니라 2쪽 서론의 정의 문장으로 가서 그 자리를 잠깐 강조한다.
  await chip.click();const mark=page.locator('#page-2 .keyword-mark');await mark.waitFor();
  const [slot,box]=await Promise.all([page.locator('#page-2').boundingBox(),mark.boundingBox()]);
  const ratio=(box.y+box.height/2-slot.y)/slot.height;assert.ok(Math.abs(ratio-(792-500+6)/792)<.03,`mark at ${ratio}`);
  assert.ok(box.y>0&&box.y<800,`mark scrolled into view at ${box.y}`);
  // 가로 위치는 선택용 글자 층에서 그 용어가 차지하는 자리와 맞는다(글꼴 폭으로 계산).
  const word=await page.evaluate(()=>{const span=[...document.querySelectorAll('#page-2 .textLayer span')].find(s=>s.textContent.includes('introduce the Patch Mixer'));const node=span.firstChild,at=node.textContent.indexOf('Patch Mixer'),range=document.createRange();range.setStart(node,at);range.setEnd(node,at+'Patch Mixer'.length);const r=range.getBoundingClientRect();return {x:r.x,w:r.width}});
  assert.ok(Math.abs(box.x+3-word.x)<4&&Math.abs(box.width-6-word.w)<6,`mark ${box.x+3}/${box.width-6} vs text ${word.x}/${word.w}`);
  await mark.waitFor({state:'detached',timeout:4000});
});

test('web capture structure areas replace PDF detection for image explanation',async t=>{
 // PDF 좌표(pt)로 글줄을 놓고, 확장이 보냈을 법한 문서 좌표(CSS px)를 페이지 이동량(ox, oy)으로 거꾸로 만든다.
 const ox=28.8,oy=-900,lines=[['Opening paragraph alpha line explains the fixture',72,740],['Second paragraph bravo line continues the text',72,700],['Third paragraph charlie line before the code',72,660]];
 const code=Array.from({length:6},(_,i)=>[`codeline${i} prints step ${i} value`,90,600-i*16]),equation=['Energy equals mass times light speed squared',150,400],after=[['Closing paragraph delta line after the figure',72,120],['Final paragraph echo line ends the page',72,90]],caption=['Figure 1: Fixture diagram drawn as a box',100,180];
 const stream=[...lines,...code,equation,...after,caption].map(([s,x,y])=>`BT /F1 12 Tf ${x} ${y} Td (${s}) Tj ET`).join('\n')+'\n100 200 300 150 re f';
 const anchor=([s,x,y],o=-1)=>({k:s.replace(/\s/g,'').toLowerCase().slice(0,16),x:(x-ox)/.75,y:(792-y-12*.34-oy)/.75-8,h:16,o});
 const box=(x0,top,x1,bottom)=>({x:(x0-ox)/.75,y:(top-oy)/.75,w:(x1-x0)/.75,h:(bottom-top)/.75});
 const structure={version:1,width:700,margin:38.4,anchors:[...[...lines,...after].map(l=>anchor(l)),...code.map(l=>anchor(l,0)),anchor(caption,1)],
  elements:[{kind:'code',...box(80,176,400,280),text:code.map(l=>l[0]).join('\n')},{kind:'figure',...box(95,438,405,618),caption:caption[0],media:[{...box(100,442,400,592),raster:false}]},{kind:'equation',...box(140,376,460,398),tex:'E = mc^2',text:equation[0]}]};
 const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
 const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1200,height:900}});
 const segments=[],explained=[];
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/file'))return route.fulfill({body:fixturePdf([stream,'BT /F1 12 Tf 72 720 Td (Other page) Tj ET']),contentType:'application/pdf'});
  if(path.endsWith('/web-structure'))return route.fulfill({json:{structure}});
  if(path.endsWith('/layout-translation')){const req=route.request().postDataJSON();segments.push(...req.segments.map(s=>s.text));return route.fulfill({json:{demo:false,complete:true,translations:req.segments.map(x=>({id:x.id,text:'번역 '+x.text}))}})}
  if(path==='/api/image-explanation'){explained.push(route.request().postDataJSON());return route.fulfill({json:{text:'설명'}})}
  const paper={id:'1',title:'Web',has_pdf:true,webCapture:{url:'https://example.com/',siteName:'Example',capturedAt:'2026-11-12T12:00:00Z'},rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
  const data=path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1'?paper:path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:[];return route.fulfill({json:data});
 });
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);await page.locator('#page-1 .figure-area').first().waitFor();
 // 구조 정보로 확인된 그림과 수식이 영역이 된다. 평범한 글줄인 수식은 PDF 기반 감지로는 잡히지 않는다.
 await page.waitForFunction(()=>document.querySelectorAll('#page-1 .figure-area').length===2);
 const area=await page.locator('#page-1 .figure-area').first().evaluate(el=>{const r=el.getBoundingClientRect(),p=el.closest('.page').getBoundingClientRect();return {x:(r.left-p.left)/p.width*612,y:(r.top-p.top)/p.height*792,right:(r.right-p.left)/p.width*612,bottom:(r.bottom-p.top)/p.height*792}});
 assert.ok(area.x<100&&area.right>400&&area.y<442&&area.bottom>612&&area.y>430&&area.bottom<630,JSON.stringify(area));
 await page.locator('#page-1 .figure-explain').first().click({force:true});await page.waitForFunction(()=>document.body.textContent.includes('설명'));
 assert.equal(explained[0].caption,caption[0]);assert.equal(explained[0].kind,'figure');
 await page.locator('#page-1 .figure-explain').nth(1).click({force:true});for(let i=0;i<40&&explained.length<2;i++)await page.waitForTimeout(50);
 assert.equal(explained[1].caption,'E = mc^2');assert.equal(explained[1].kind,'equation');
 assert.equal(await page.locator('.page-translate').count(),0);
});

// 본문(1쪽)의 인용 링크가 참고 문헌(2쪽) 항목 첫 줄 위를 가리키는 PDF. 참고 문헌은 저자·연도 양식에 내어쓰기다.
function citedPdf(){
  const text=(s,x,y,size=11)=>`BT /F1 ${size} Tf ${x} ${y} Td (${s}) Tj ET`;
  const body=[text('We build on prior work Deletang et al. 2023 for this study.',72,692),text('Another sentence of the body text follows here.',72,670)].join('\n');
  const refs=[text('References',72,740,14),text('Ada Lovelace and Charles Babbage. Notes on the analytical engine. Scientific',71,700,9),text('Memoirs, 1843.',81,689,9),
    text('Gregoire Deletang, Anian Ruoss, and Joel Veness. Language modeling is',71,660,9),text('compression. arXiv preprint arXiv:2309.10668, 2023.',81,649,9),text('Next Author. Another title of a paper. 2024.',71,625,9)].join('\n');
  // 둘째 링크는 목차처럼 이름 붙은 절 목적지(section.2)를 가리킨다.
  const objects=['<< /Type /Catalog /Pages 2 0 R /Names << /Dests << /Names [(section.2) [5 0 R /XYZ 0 760 null]] >> >> >>','<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 8 0 R >> >> /Contents 4 0 R /Annots [7 0 R 9 0 R] >>',`<< /Length ${Buffer.byteLength(body)} >>\nstream\n${body}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 8 0 R >> >> /Contents 6 0 R >>',`<< /Length ${Buffer.byteLength(refs)} >>\nstream\n${refs}\nendstream`,
    '<< /Type /Annot /Subtype /Link /Rect [200 688 330 704] /Border [0 0 0] /Dest [5 0 R /XYZ 46 670 null] >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Annot /Subtype /Link /Rect [72 666 300 680] /Border [0 0 0] /Dest (section.2) >>'];
  let pdf='%PDF-1.4\n';const offsets=[];
  objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${object}\nendobj\n`});
  const start=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf);
}

test('citation preview shows one reference with title link, authors and abstract and closes on Escape or outside click',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1200,height:900}});
  const asked=[];let found=true;
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/file'))return route.fulfill({body:citedPdf(),contentType:'application/pdf'});
    if(path.endsWith('/reference-preview')){asked.push(route.request().postDataJSON());if(!found)return route.fulfill({json:{found:false}});return route.fulfill({json:{found:true,source:'arxiv',title:'Language Modeling Is Compression',authors:['Grégoire Delétang','Anian Ruoss','Joel Veness'],authorCount:12,abstract:'It has long been established that predictive models can be transformed into lossless compressors.',url:'https://arxiv.org/abs/2309.10668'}})}
    const paper={id:'1',title:'Fixture',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
    const data=path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1'?paper:path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:[];return route.fulfill({json:data});
  });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);await page.locator('#page-1 .pdf-link span').first().waitFor();
  // 링크 둘 중 위쪽(본문 인용)이 참고 문헌을, 아래쪽(목차형)이 2쪽 절을 가리킨다.
  const links=await page.locator('#page-1 .pdf-link span').evaluateAll(spans=>spans.map(s=>s.getBoundingClientRect().top));assert.equal(links.length,2);
  const cite=page.locator('#page-1 .pdf-link span').nth(links[0]<links[1]?0:1),toc=page.locator('#page-1 .pdf-link span').nth(links[0]<links[1]?1:0);
  await cite.click();
  const title=page.locator('.result-popup .reference-title');await title.waitFor();
  await page.waitForFunction(()=>document.querySelector('.result-popup .reference-abstract'));
  // 클릭한 항목 하나만 읽어 서버에 묻는다(앞뒤 항목의 글이 섞이지 않음).
  assert.equal(asked[0].title,'Language modeling is compression');assert.equal(asked[0].arxiv,'2309.10668');
  assert.equal(asked[0].text,'Gregoire Deletang, Anian Ruoss, and Joel Veness. Language modeling is compression. arXiv preprint arXiv:2309.10668, 2023.');
  assert.equal(await title.textContent(),'Language Modeling Is Compression');assert.equal(await title.getAttribute('href'),'https://arxiv.org/abs/2309.10668');
  assert.equal(await page.locator('.result-popup .reference-authors').textContent(),'Grégoire Delétang, Anian Ruoss, Joel Veness, et al.');
  assert.match(await page.locator('.result-popup .reference-abstract').textContent(),/lossless compressors/);
  // 제목·저자·초록이 위에서 아래로 놓이고, 팝업은 누른 링크 바로 아래 같은 왼쪽 위치에 뜬다.
  const tops=await page.evaluate(()=>['.reference-title','.reference-authors','.reference-abstract'].map(s=>document.querySelector('.result-popup '+s).getBoundingClientRect().top));assert.ok(tops[0]<tops[1]&&tops[1]<tops[2],`order ${tops}`);
  const box=await page.locator('.result-popup').boundingBox(),link=await cite.boundingBox();
  assert.ok(box.y>=link.y+link.height&&box.y-(link.y+link.height)<20,`popup top ${box.y}, link bottom ${link.y+link.height}`);assert.ok(Math.abs(box.x-link.x)<20,`popup left ${box.x}, link left ${link.x}`);
  await page.keyboard.press('Escape');await page.locator('.result-popup').waitFor({state:'detached'});
  // 초록이 없으면 그 사실만 알리고, 제목·저자가 겹치는 참고 문헌 원문은 다시 보이지 않는다.
  found=false;await cite.click();await page.locator('.result-popup .reference-title').waitFor();await page.getByText('초록을 찾지 못했습니다.').waitFor();
  assert.equal(await page.locator('.result-popup .reference-source').count(),0);assert.equal(await page.locator('.result-popup .reference-authors').count(),1);found=true;
  await page.mouse.click(30,450);await page.locator('.result-popup').waitFor({state:'detached'});
  // 목차·절 링크는 팝업 없이 그 위치로 이동한다.
  await toc.click();await page.waitForFunction(()=>{const s=document.querySelector('.pdf-scroll').getBoundingClientRect(),p=document.getElementById('page-2').getBoundingClientRect();return Math.abs(p.top-s.top)<60});
  assert.equal(await page.locator('.result-popup').count(),0);assert.equal(asked.length,2);
  // 번호 없는(저자·연도) 참고 문헌도 PDF의 인용 목적지로 목록을 만든다.
  await page.getByRole('button',{name:'인용 관계'}).click();await page.locator('.relation-item .reference-title').first().waitFor();
  assert.equal(await page.locator('.relation-item').count(),1);assert.match(await page.locator('.relation-item .reference-title').textContent(),/Language modeling is compression/);assert.equal(await page.locator('.reference-source').getAttribute('href'),'https://arxiv.org/abs/2309.10668');
});

test('reader reopens a paper at the last page read, offers to start over and saves the page',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1200,height:700}});
  const positions=[];
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/file'))return route.fulfill({body:citedPdf(),contentType:'application/pdf'});
    if(path.endsWith('/position')){positions.push(route.request().postDataJSON().page);return route.fulfill({status:204})}
    const paper={id:'1',title:'Fixture',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01',last_page:2};
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1'?paper:path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:[]});
  });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);
  const toast=page.locator('.resume-toast');await toast.waitFor();assert.match(await toast.textContent(),/2쪽에서 이어 읽기/);
  await page.waitForFunction(()=>{const s=document.querySelector('.pdf-scroll').getBoundingClientRect(),p=document.getElementById('page-2').getBoundingClientRect();return Math.abs(p.top-s.top)<60});
  // 이어 읽은 쪽을 2초 뒤 저장하고, 옮기기 전의 1쪽은 저장하지 않는다.
  await page.waitForTimeout(2300);assert.deepEqual(positions,[2]);
  await toast.getByRole('button',{name:'처음부터'}).click();await toast.waitFor({state:'detached'});
  await page.waitForFunction(()=>{const s=document.querySelector('.pdf-scroll').getBoundingClientRect(),p=document.getElementById('page-1').getBoundingClientRect();return Math.abs(p.top-s.top)<60});
  await page.waitForTimeout(2300);assert.deepEqual(positions,[2,1]);
});

test('library cards replace the table where the list is too narrow and hide secondary fields',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const paper={id:'1',title:'A card title',has_pdf:true,rating:3,tags:['vision'],folders:[],note:'private note',text:'',created_at:'2026-01-01'};
  const open=async viewport=>{const page=await browser.newPage({viewport});await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;return libraryRoute(route,[paper])||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:[]})});
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);await page.getByRole('link',{name:'A card title'}).waitFor();return page};
  const layout=page=>page.evaluate(()=>({head:getComputedStyle(document.querySelector('.table-wrap thead')).display,row:getComputedStyle(document.querySelector('.table-wrap tbody tr')).display,note:getComputedStyle(document.querySelector('.note-cell')).display,tags:getComputedStyle(document.querySelector('.tag-list')).display}));
  // 스마트폰: 카드. 제목·레이팅·태그만 보이고 노트는 숨긴다.
  const phone=await open({width:390,height:844});assert.deepEqual(await layout(phone),{head:'none',row:'block',note:'none',tags:'flex'});
  // 넓은 화면: 표. 정보 패널을 열어 목록이 좁아지면 카드로 바뀌고, 목록을 계속 누를 수 있다.
  const wide=await open({width:1280,height:800});assert.equal((await layout(wide)).head,'table-header-group');
  const row=await wide.locator('.table-wrap tbody tr').boundingBox();await wide.mouse.click(row.x+row.width-120,row.y+row.height/2);
  await wide.getByRole('heading',{name:'논문 정보'}).waitFor();assert.equal((await layout(wide)).head,'none');
  await wide.getByRole('link',{name:'A card title'}).click();assert.equal(new URL(wide.url()).pathname,'/paper/1');
});

test('region explanation captures a dragged area of the PDF page',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1200,height:900}});
  const explained=[];
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
    if(path==='/api/image-explanation'){explained.push(route.request().postDataJSON());return route.fulfill({json:{text:'영역 설명 결과'}})}
    const paper={id:'1',title:'Fixture',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
    const data=path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1'?paper:path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:[];return route.fulfill({json:data});
  });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);await page.locator('#page-1 .textLayer span').first().waitFor();
  await page.getByRole('button',{name:'영역을 골라 설명'}).click();await page.locator('#page-1 .region-layer').waitFor();
  // Esc는 모드를 끈다.
  await page.keyboard.press('Escape');await page.locator('.region-layer').first().waitFor({state:'detached'});
  await page.getByRole('button',{name:'영역을 골라 설명'}).click();
  const box=await page.locator('#page-1 .region-layer').boundingBox();
  await page.mouse.move(box.x+60,box.y+60);await page.mouse.down();await page.mouse.move(box.x+200,box.y+140,{steps:4});
  assert.equal(await page.locator('#page-1 .region-box').count(),1);await page.mouse.up();
  await page.locator('.result-popup').getByText('영역 설명 결과').waitFor();
  assert.equal(explained.length,1);assert.equal(explained[0].kind,'figure');assert.equal(explained[0].caption,'');assert.match(explained[0].image,/^data:image\/jpeg;base64,/);assert.equal(explained[0].page,1);
  // 한 번 고르면 모드가 끝난다.
  assert.equal(await page.locator('.region-layer').count(),0);
});

test('graph pinch with two fingers zooms around the fingers',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:900,height:900},hasTouch:true});const page=await context.newPage();
  const graph={nodes:[{id:'a',title:'Paper A',citation_count:800,year:2020},{id:'b',title:'Paper B',citation_count:900,year:2021}],edges:[{source:'a',target:'b'}],unmatched:[],truncated:false};
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;return libraryRoute(route)||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/library/graph'?graph:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);await page.getByRole('button',{name:'그래프'}).click();
  const canvas=page.locator('.graph-canvas');await canvas.waitFor();await page.locator('.graph-canvas g[role=button]').first().waitFor();
  const scale=()=>canvas.evaluate(svg=>Number(svg.querySelector('g[transform*="scale"]').getAttribute('transform').match(/scale\(([\d.]+)/)[1]));
  const before=await scale(),b=await canvas.boundingBox(),cdp=await context.newCDPSession(page);
  // 그래프 바깥 여백(배경)에서 두 손가락을 벌린다.
  const cx=b.x+b.width/2,cy=b.y+b.height-40,touch=(type,d)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:cx-d,y:cy,id:1},{x:cx+d,y:cy,id:2}]});
  await touch('touchStart',30);for(const d of [40,60,80,100,120])await touch('touchMove',d);await touch('touchEnd',0);
  const after=await scale();assert.ok(after>before*3.5&&after<=4,`scale ${before} -> ${after}`);
});

test('graph keeps the node shown in the details panel highlighted after clicking elsewhere',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1200,height:900}});
  const graph={nodes:[{id:'a',title:'Paper A',citation_count:800,year:2020},{id:'b',title:'Paper B',citation_count:900,year:2021}],edges:[{source:'a',target:'b'}],unmatched:[],truncated:false};
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;return libraryRoute(route)||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/library/graph'?graph:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);await page.getByRole('button',{name:'그래프'}).click();
  const canvas=page.locator('.graph-canvas'),node=name=>canvas.getByRole('button',{name,exact:true}),selected=()=>canvas.locator('g.selected').evaluateAll(els=>els.map(el=>el.getAttribute('aria-label')));
  await node('Paper A').waitFor();await page.waitForTimeout(300);
  await node('Paper A').click();await page.locator('.library-details').waitFor();
  // 배경을 눌러 포커스가 노드를 떠나도 패널에 보이는 논문의 노드는 하이라이트가 남는다.
  const b=await canvas.boundingBox();await page.mouse.click(b.x+8,b.y+8);
  assert.deepEqual(await selected(),['Paper A']);assert.ok(await page.locator('.library-details').isVisible());
  await node('Paper B').click();assert.deepEqual(await selected(),['Paper B']);
  // 읽을 목록에 넣으면 노드가 바로 읽을 목록 모양이 되고, 서버 반영 뒤 그래프는 화면을 비우지 않고 조용히 다시 받아 확대와 노드 위치를 그대로 둔다.
  let release,graphCalls=0;const gate=new Promise(r=>release=r),item={id:'item-b',title:'Paper B',has_pdf:false,in_reading_list:true,rating:0,tags:[],folders:[],note:'',created_at:'2026-01-01'};
  await page.unroute('**/api/**');
  await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;
    if(path==='/api/reading-list'){await gate;return route.fulfill({json:item})}
    if(path==='/api/library/graph'){graphCalls++;return route.fulfill({json:{...graph,nodes:graph.nodes.map(n=>n.id==='b'?{...n,paper:item}:n)}})}
    return libraryRoute(route,[item])||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:[]})});
  await page.getByRole('button',{name:'그래프 확대'}).click();await page.waitForTimeout(800);
  const layer=page.locator('svg.graph-canvas > g'),zoomBefore=await layer.getAttribute('transform'),place=async()=>(await node('Paper B').getAttribute('transform')).match(/[-\d.]+/g).map(Number),before=await place();
  await page.locator('.library-details').getByRole('button',{name:'읽을 목록에 추가'}).click();
  await node('Paper B').locator('rect').waitFor();assert.equal(graphCalls,0);
  release();await page.locator('.library-details').getByRole('button',{name:'읽기 목록에서 제거'}).waitFor();await page.waitForTimeout(600);
  assert.equal(graphCalls,1);assert.equal(await page.getByText('그래프를 불러오는 중…').count(),0);
  assert.equal(await layer.getAttribute('transform'),zoomBefore);
  const after=await place();assert.ok(Math.hypot(after[0]-before[0],after[1]-before[1])<40,`node moved from ${before} to ${after}`);
});

test('details panel keywords toggle tags and tag chips can be renamed in place',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:900}}),saved=[];
  const paper={id:'1',title:'Fixture',has_pdf:true,rating:0,tags:['Multimodal Large Language Model'],folders:[],note:'',created_at:'2026-01-01'};
  const metadata={authors:[],author_count:0,keywords:['multimodal large language model','vision transformer'],counts_by_year:[]};
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(path==='/api/papers/1/organization'&&method==='PUT'){saved.push(route.request().postDataJSON().tags);return route.fulfill({json:{}})}
    const listed=libraryRoute(route,[paper]);if(listed)return listed;
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1/metadata'?{metadata}:path==='/api/papers/1'?paper:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);await page.locator('tbody tr td.date-cell').first().click();
  const panel=page.locator('.library-details'),keyword=name=>panel.locator('.keyword-toggle').filter({hasText:name}),chips=()=>panel.locator('.tag-input .tag-text').allTextContents();
  // 대소문자가 달라도 이미 태그에 있는 키워드는 −로 보인다.
  await keyword('multimodal').waitFor();assert.equal(await keyword('multimodal').getAttribute('aria-pressed'),'true');assert.equal(await keyword('multimodal').locator('b').textContent(),'−');assert.equal(await keyword('vision').locator('b').textContent(),'+');
  await keyword('vision').click();assert.deepEqual(await chips(),['Multimodal Large Language Model','vision transformer']);assert.equal(await keyword('vision').locator('b').textContent(),'−');
  await keyword('multimodal').click();assert.deepEqual(await chips(),['vision transformer']);assert.equal(await keyword('multimodal').locator('b').textContent(),'+');
  // 칩 글자를 눌러 고치고 Enter로 확정한다. Esc는 취소한다.
  await panel.getByRole('button',{name:'vision transformer 태그 고치기'}).click();await panel.locator('.tag-edit').fill('ViT');await page.keyboard.press('Enter');
  assert.deepEqual(await chips(),['ViT']);assert.equal(await keyword('vision').locator('b').textContent(),'+');
  await panel.getByRole('button',{name:'ViT 태그 고치기'}).click();await panel.locator('.tag-edit').fill('Other');await page.keyboard.press('Escape');assert.deepEqual(await chips(),['ViT']);
  await panel.getByRole('button',{name:'저장'}).click();await page.waitForTimeout(200);assert.deepEqual(saved,[['ViT']]);
});

test('papers added while a folder is open move into that folder and keep their tags',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:900}}),folder='11111111-2222-4333-8444-555555555555',puts=[];
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(method==='PUT'&&path.endsWith('/organization')){puts.push([path.split('/')[3],route.request().postDataJSON()]);return route.fulfill({json:{}})}
    if(path.endsWith('/organization'))return route.fulfill({json:{folders:['99999999-2222-4333-8444-555555555555'],tags:['kept']}});
    const listed=libraryRoute(route,[],[{id:folder,name:'Vision',parent_id:null}]);if(listed)return listed;
    const json=path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/import/arxiv'?{id:'2'}:path==='/api/reading-list'?{id:'3'}
      :path==='/api/catalog'?[{id:'W1',title:'Catalog paper',citation_count:1,openalex_id:'https://openalex.org/W1'}]:path==='/api/papers/2'?{id:'2',title:'Imported',has_pdf:false,tags:[],folders:[folder]}:[];
    return route.fulfill({json})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);await page.locator('.library-nav').getByRole('button',{name:'Vision',exact:true}).click();
  await page.getByRole('button',{name:'논문 추가'}).click();await page.getByRole('menuitem',{name:/공용 논문 검색/}).click();
  await page.locator('#catalog-search').fill('vision');await page.getByRole('button',{name:'검색',exact:true}).click();await page.getByRole('button',{name:'읽을 목록에 추가'}).click();
  await page.getByRole('status').waitFor();assert.deepEqual(puts,[['3',{folders:[folder],tags:['kept']}]]);
  await page.getByRole('dialog').getByRole('button',{name:'닫기'}).click();
  await page.getByRole('button',{name:'논문 추가'}).click();await page.getByRole('menuitem',{name:/arXiv에서 가져오기/}).click();
  await page.locator('#arxiv').fill('1706.03762');await page.getByRole('button',{name:'가져오기',exact:true}).click();
  await page.waitForURL(/\/paper\/2$/);assert.deepEqual(puts.at(-1),['2',{folders:[folder],tags:['kept']}]);
});

test('folder tree expands, shows the path, and creates, moves, deletes and assigns folders',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:900}}),calls=[];
  const research='11111111-2222-4333-8444-555555555555',vision='22222222-2222-4333-8444-555555555555';
  const folders=[{id:research,name:'Research',parent_id:null},{id:vision,name:'Vision',parent_id:research}];
  const paper={id:'1',title:'Fixture',has_pdf:true,rating:0,tags:[],folders:[vision],note:'',created_at:'2026-01-01'};
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(method!=='GET'&&path!=='/api/preferences')calls.push([method,path,route.request().postDataJSON()]);
    if(method==='DELETE')return route.fulfill({status:204});
    return libraryRoute(route,[paper],folders)||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:{}})});
  page.on('dialog',dialog=>dialog.accept());
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  const nav=page.locator('.library-nav');await nav.getByRole('button',{name:'Research',exact:true}).waitFor();
  // 라이브러리는 폴더에 든 논문 대신 맨 위 폴더와 그 안의 논문 수(하위 폴더 포함)를 보인다. 사이드바 폴더 줄에도 논문 수가 보인다.
  await page.locator('.table-wrap .folder-entry',{hasText:'Research'}).waitFor();assert.equal(await page.locator('.table-wrap .folder-entry .folder-count').innerText(),'1편');
  assert.equal(await page.getByRole('link',{name:'Fixture'}).count(),0);assert.equal(await nav.locator('.folder-row',{hasText:'Research'}).locator('.nav-count').innerText(),'1');
  // 검색하면 폴더 안 논문도 찾고, 폴더 줄은 숨긴다.
  await page.locator('#search').fill('fix');await page.getByRole('link',{name:'Fixture'}).waitFor();assert.equal(await page.locator('.table-wrap .folder-entry').count(),0);await page.locator('#search').fill('');
  // 하위 폴더는 펼쳐야 보이고, 열면 제목에 상위 폴더 경로가 붙는다.
  assert.equal(await nav.getByRole('button',{name:'Vision',exact:true}).count(),0);
  await nav.getByRole('button',{name:'Research 펼치기'}).click();await nav.getByRole('button',{name:'Vision',exact:true}).click();
  assert.equal((await page.locator('.library-head h1').textContent()).replace(/\s/g,''),'Research/Vision');
  // 표의 폴더 칸은 상위 폴더까지 경로로 보이고, 전체 경로는 도움말로도 보인다.
  const chip=page.locator('tbody .folder-list>span').first();assert.deepEqual(await chip.locator('.folder-path-part').allInnerTexts(),['Research','Vision']);assert.equal(await chip.getAttribute('title'),'Research / Vision');
  await page.locator('.library-head h1 .crumb').waitFor();
  // 하위 폴더를 보는 중에도 상위 폴더를 접을 수 있다.
  await nav.getByRole('button',{name:'Research 접기'}).click();assert.equal(await nav.getByRole('button',{name:'Vision',exact:true}).count(),0);
  await nav.getByRole('button',{name:'Research 펼치기'}).click();
  const menu=async(folder,action)=>{await nav.getByRole('button',{name:`${folder} 폴더 메뉴`}).click();await nav.getByRole('menuitem',{name:action}).click()};
  await menu('Vision','하위 폴더 만들기');assert.equal(await page.locator('.dialog h2').textContent(),"'Vision' 안에 새 폴더");
  await page.locator('.dialog input').fill('ViT');await page.getByRole('button',{name:'만들기'}).click();
  await menu('Vision','옮기기');await page.locator('.dialog').getByRole('button',{name:/옮길 위치/}).click();await page.getByRole('menuitemradio',{name:'맨 위'}).click();await page.locator('.dialog').getByRole('button',{name:'옮기기'}).click();
  await menu('Research','삭제');
  // 정보 패널의 폴더는 경로로 하나만 고른다.
  await page.locator('tbody tr td.date-cell').first().click();const select=page.locator('.library-details .folder-select');
  // 닫힌 폴더 칸은 폴더 이름만 보이고 전체 경로는 도움말로 보인다. 펼친 목록은 경로로 보인다.
  assert.equal(await select.locator('.dropdown-trigger').textContent(),'Vision');assert.equal(await select.locator('.dropdown-label').getAttribute('title'),'Research / Vision');
  await select.locator('.dropdown-trigger').click();await select.getByRole('menuitemradio',{name:'Research',exact:true}).click();await page.getByRole('button',{name:'저장'}).click();
  await page.waitForTimeout(300);
  assert.deepEqual(calls.map(([m,p,b])=>[m,p,b]),[['POST','/api/folders',{name:'ViT',parentId:vision}],['PATCH',`/api/folders/${vision}`,{parentId:null}],['DELETE',`/api/folders/${research}`,null],
    ['PATCH','/api/papers/1',{title:'Fixture',note:'',rating:0}],['PUT','/api/papers/1/organization',{folders:[research],tags:[]}]]);
  // 터치 기기처럼 포커스가 옮겨 가지 않아도 메뉴 바깥을 누르면 폴더 메뉴와 드롭다운이 닫힌다.
  const tapOutside=()=>page.evaluate(()=>document.querySelector('.library-head h1').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})));
  await nav.getByRole('button',{name:'Research 폴더 메뉴'}).click();await page.getByRole('menuitem',{name:'옮기기'}).waitFor();
  await tapOutside();await page.getByRole('menuitem',{name:'옮기기'}).waitFor({state:'detached'});
  await select.locator('.dropdown-trigger').click();await select.getByRole('menuitemradio').first().waitFor();
  await tapOutside();await select.getByRole('menuitemradio').first().waitFor({state:'detached'});
  // 끌어서 폴더에 넣기: 논문 줄은 그 폴더로, 폴더는 다른 폴더 아래나(머리글 `폴더`에 놓으면) 맨 위로 옮긴다. 자기 하위 폴더에는 놓을 수 없다.
  const navFolder=name=>nav.locator('.folder-row',{has:page.getByRole('button',{name,exact:true})});
  const before=calls.length;
  await page.locator('tbody tr',{hasText:'Fixture'}).dragTo(navFolder('Research'));
  await navFolder('Vision').dragTo(nav.locator('.nav-heading'));
  await navFolder('Research').dragTo(navFolder('Vision'));
  await page.waitForTimeout(300);
  assert.deepEqual(calls.slice(before).filter(([,p])=>p!=='/api/me/preferences').map(([m,p,b])=>[m,p,b]),[['PUT','/api/papers/1/organization',{folders:[research],tags:[]}],['PATCH',`/api/folders/${vision}`,{parentId:null}]]);
});

test('a folder lists its child folders above its papers, and the move list grows the dialog within a limit',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const id=n=>`${String(n).padStart(8,'0')}-2222-4333-8444-555555555555`,research=id(1),agents=id(2);
  const folders=[{id:research,name:'Research',parent_id:null},{id:agents,name:'Agents',parent_id:research},...Array.from({length:20},(_,i)=>({id:id(10+i),name:`Topic ${String(i).padStart(2,'0')}`,parent_id:null}))];
  const paper={id:'1',title:'Fixture',has_pdf:true,rating:0,tags:[],folders:[agents],note:'',created_at:'2026-01-01'};
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
    return libraryRoute(route,[paper],folders)||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:{}})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  const nav=page.locator('.library-nav');await nav.getByRole('button',{name:'Research',exact:true}).click();
  // 상위 폴더에 논문이 없어도 하위 폴더 줄이 보이고, 빈 목록 안내는 보이지 않는다.
  const child=page.locator('.table-wrap .folder-entry');await child.waitFor();assert.equal((await child.innerText()).replace(/\s+/g,''),'Agents1편');
  assert.equal(await page.getByText('논문이 없습니다').count(),0);
  // 툴바의 논문 수는 하위 폴더에 든 논문까지 합친 수다(바로 든 논문이 없어도 1편).
  assert.equal(await page.locator('.result-count').innerText(),'1편');
  await child.click();await page.locator('.library-head h1',{hasText:'Agents'}).waitFor();await page.getByRole('link',{name:'Fixture'}).waitFor();
  assert.equal(await page.locator('.table-wrap .folder-entry').count(),0);
  // 옮길 위치 목록을 열면 대화상자가 늘어나고, 목록은 최대 높이 안에서 스크롤한다.
  await nav.getByRole('button',{name:'Agents 폴더 메뉴'}).click();await page.getByRole('menuitem',{name:'옮기기'}).click();
  const dialog=page.locator('form.dialog'),closed=(await dialog.boundingBox()).height;
  await dialog.getByRole('button',{name:/옮길 위치/}).click();const menu=dialog.locator('.menu');await menu.waitFor();
  const opened=(await dialog.boundingBox()).height,box=await menu.boundingBox();
  assert.ok(opened>closed+100,`dialog ${closed} → ${opened}`);assert.ok(box.height<=242,`menu ${box.height}`);
  assert.ok(await menu.evaluate(m=>m.scrollHeight>m.clientHeight));assert.ok(await dialog.evaluate(d=>d.scrollHeight<=d.clientHeight+1));
});

test('unfiled papers show a dashed folder suggestion that can be accepted, dismissed or requested again',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:900}}),calls=[];
  const research='11111111-2222-4333-8444-555555555555',vision='22222222-2222-4333-8444-555555555555',folders=[{id:research,name:'Reinforcement Learning and Long Research Topics',parent_id:null},{id:vision,name:'Vision Transformers for Dense Prediction',parent_id:research}];
  let papers=[{id:'1',title:'Suggested',has_pdf:true,rating:0,tags:['kept'],folders:[],note:'',created_at:'2026-01-02',folderSuggestion:{folderId:vision,reason:'Vision 논문을 인용함'}},
   {id:'2',title:'Unsuggested',has_pdf:true,rating:0,tags:[],folders:[],note:'',created_at:'2026-01-01',folderSuggestion:null}];
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(method!=='GET')calls.push([method,path,route.request().postDataJSON()]);
    if(path==='/api/papers/1/organization'&&method==='PUT')papers=papers.map(p=>p.id==='1'?{...p,folders:[vision],folderSuggestion:null}:p);
    if(path.endsWith('/folder-suggestion')&&method==='DELETE')return route.fulfill({status:204});
    if(path==='/api/papers/2/folder-suggestion')return route.fulfill({json:{folderId:vision,reason:'다시 받은 제안'}});
    return libraryRoute(route,papers,folders)||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:{}})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  const row=title=>page.locator('tbody tr',{hasText:title});
  // 제안은 점선 칩과 이유 도움말로 보이고, 제안이 없는 논문은 포인터를 올리면 `제안 받기`가 보인다.
  const chip=row('Suggested').locator('.folder-suggestion');await chip.waitFor();
  assert.equal(await chip.getAttribute('title'),'Reinforcement Learning and Long Research Topics / Vision Transformers for Dense Prediction\nVision 논문을 인용함');
  // 칸이 좁으면 상위·하위 폴더 이름이 함께 줄어 둘 다 보인다.
  await chip.evaluate(c=>{c.style.maxWidth='220px'});const widths=await chip.locator('.folder-path-part').evaluateAll(parts=>parts.map(p=>p.getBoundingClientRect().width));
  assert.equal(widths.length,2);assert.ok(widths.every(w=>w>30),`part widths ${widths}`);await chip.evaluate(c=>{c.style.maxWidth=''});
  await row('Unsuggested').hover();await row('Unsuggested').getByRole('button',{name:'제안 받기'}).click();
  await row('Unsuggested').locator('.folder-suggestion').waitFor();assert.match(await row('Unsuggested').locator('.folder-suggestion').getAttribute('title'),/\n다시 받은 제안$/);
  assert.deepEqual(calls.at(-1),['POST','/api/papers/2/folder-suggestion',{}]);
  // 거절과 받기
  await row('Unsuggested').getByRole('button',{name:'Unsuggested 폴더 제안 거절'}).click();await row('Unsuggested').locator('.folder-suggestion').waitFor({state:'detached'});
  assert.deepEqual(calls.at(-1),['DELETE','/api/papers/2/folder-suggestion',null]);
  await row('Suggested').getByRole('button',{name:/^Suggested .* \/ Vision Transformers for Dense Prediction 폴더에 넣기$/}).click();await page.getByRole('link',{name:'Suggested',exact:true}).waitFor({state:'detached'});
  // 폴더에 넣은 논문은 라이브러리 목록에서 빠지고 맨 위 폴더 줄의 논문 수에 더해진다.
  await page.locator('.folder-entry .folder-count',{hasText:'1편'}).waitFor();
  assert.deepEqual(calls.find(c=>c[1]==='/api/papers/1/organization'),['PUT','/api/papers/1/organization',{folders:[vision],tags:['kept']}]);
});

test('the folder column header accepts every pending suggestion at once and hides when none are left',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:900}}),puts=[];
  const research='11111111-2222-4333-8444-555555555555',vision='22222222-2222-4333-8444-555555555555',folders=[{id:research,name:'Research',parent_id:null},{id:vision,name:'Vision',parent_id:research}];
  const paper=(id,folderSuggestion)=>({id,title:`Paper ${id}`,has_pdf:true,rating:0,tags:[`t${id}`],folders:[],note:'',created_at:'2026-01-01',folderSuggestion});
  let papers=[paper('1',{folderId:vision,reason:''}),paper('2',{folderId:research,reason:''}),paper('3',null),paper('4',{folderId:'99999999-2222-4333-8444-555555555555',reason:''})];
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(method==='POST'&&path==='/api/library/bulk'){const body=route.request().postDataJSON();puts.push(body);papers=papers.map(p=>{const item=body.items.find(i=>i.id===p.id);return item?{...p,folders:[item.folderId],folderSuggestion:null}:p});return route.fulfill({json:{changed:body.items.length}})}
    return libraryRoute(route,papers,folders)||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:{}})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  // 지워진 폴더를 가리키는 제안(Paper 4)은 보이지 않으므로 세지 않는다.
  const all=page.getByRole('columnheader',{name:/폴더/}).getByRole('button',{name:'폴더 제안 2개 모두 받기'});await all.waitFor();assert.equal((await all.innerText()).trim(),'');
  await all.click();await page.getByRole('link',{name:'Paper 1'}).waitFor({state:'detached'});await page.getByRole('link',{name:'Paper 2'}).waitFor({state:'detached'});
  assert.deepEqual(puts,[{action:'move',items:[{id:'1',folderId:vision},{id:'2',folderId:research}]}]);
  assert.equal(await page.getByRole('button',{name:/모두 받기/}).count(),0);
  assert.equal(await page.locator('.folder-entry .folder-count').innerText(),'2편');
});

test('library pages through the server list, chooses columns, and moves or trashes several selected papers',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1400,height:900}}),vision='22222222-2222-4333-8444-555555555555',folders=[{id:vision,name:'Vision',parent_id:null}],requests=[],writes=[],folderRequests=[];
  // 25편, 번호가 작을수록 최근에 열었다. 1번에만 3줄 요약과 서지 정보가 있다.
  let papers=Array.from({length:25},(_,i)=>({id:String(i+1),title:`Paper ${String(i+1).padStart(2,'0')}`,has_pdf:true,rating:0,tags:[],folders:[],note:'',created_at:'2026-01-01',last_opened_at:`2026-02-${String(28-i).padStart(2,'0')}`,folderSuggestion:null,
    ...(i===0?{short_summary:'**문제** 첫 줄 문장\n\n**방법** 둘째 줄 문장',first_author:'Ada Lovelace',author_count:3,venue:'NeurIPS',publication_year:2024}:{})}));
  await page.route('**/api/**',route=>{const url=new URL(route.request().url()),path=url.pathname,method=route.request().method();
    if(path==='/api/library')requests.push(Object.fromEntries(url.searchParams));if(path==='/api/folders')folderRequests.push(1);
    if(method==='POST'&&path==='/api/library/bulk'){const body=route.request().postDataJSON();writes.push(body);
      papers=papers.map(p=>body.action==='move'?(body.items.some(i=>i.id===p.id)?{...p,folders:[body.items.find(i=>i.id===p.id).folderId]}:p):body.action==='trash'&&body.ids.includes(p.id)?{...p,deleted_at:'2026-03-01T00:00:00Z'}:p);return route.fulfill({json:{}})}
    if(method==='PATCH'&&path.startsWith('/api/papers/')){writes.push(['PATCH',path,route.request().postDataJSON()]);return route.fulfill({json:{}})}
    return libraryRoute(route,papers,folders)||route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:{}})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  const rows=page.locator('tbody tr:not(.folder-entry)'),titles=()=>rows.locator('.paper-title-link').allInnerTexts();
  // 서버가 기본 20편씩 준다. 첫 페이지에만 폴더 줄이 있고, 아래에 페이지 번호가 있다.
  await page.getByRole('link',{name:'Paper 20'}).waitFor();assert.equal(await rows.count(),20);assert.deepEqual(requests.at(-1),{view:'all',page:'1',pageSize:'20',sort:'opened',tags:'1'});
  assert.equal(await page.locator('.result-count').innerText(),'25편');await page.locator('.folder-entry',{hasText:'Vision'}).waitFor();
  await page.getByRole('navigation',{name:'페이지'}).getByRole('button',{name:'2',exact:true}).click();await page.getByRole('link',{name:'Paper 25'}).waitFor();
  assert.deepEqual(await titles(),['Paper 21','Paper 22','Paper 23','Paper 24','Paper 25']);assert.equal(await page.locator('.folder-entry').count(),0);
  await page.getByRole('button',{name:'이전 페이지'}).click();await page.getByRole('link',{name:'Paper 01'}).waitFor();
  // 3줄 요약 칸은 첫 줄(이름표 뺌)을, 도움말은 이름표를 붙인 줄들을 보인다. 저자·학회·발행 연도는 처음엔 꺼져 있다.
  const first=rows.filter({hasText:'Paper 01'});assert.equal(await first.locator('.summary-cell').innerText(),'첫 줄 문장');
  assert.equal(await first.locator('.summary-cell').getAttribute('title'),'문제: 첫 줄 문장\n방법: 둘째 줄 문장');
  assert.equal(await page.getByRole('columnheader',{name:'저자'}).count(),0);
  await page.getByRole('button',{name:'보기 설정'}).click();const settings=page.getByRole('dialog',{name:'보기 설정'});
  await settings.getByLabel('저자').check();await settings.getByLabel('학회').check();await settings.getByLabel('노트').uncheck();
  await page.getByRole('columnheader',{name:'저자'}).waitFor();assert.equal(await page.getByRole('columnheader',{name:'노트'}).count(),0);
  assert.equal(await first.locator('td[data-label="저자"]').innerText(),'Ada Lovelace 외 2명');assert.equal(await first.locator('td[data-label="학회"]').innerText(),'NeurIPS');
  // 페이지당 개수를 바꾸면 첫 페이지부터 다시 받는다.
  await settings.getByRole('button',{name:'10',exact:true}).click();await page.getByRole('navigation',{name:'페이지'}).getByRole('button',{name:'3',exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('tbody tr:not(.folder-entry)').length===10);
  assert.deepEqual([requests.at(-1).page,requests.at(-1).pageSize],['1','10']);
  await page.keyboard.press('Escape');
  // 여러 편을 골라 폴더로 옮기면 하나씩 옮긴 뒤 목록을 다시 받는다(폴더에 든 논문은 라이브러리 목록에서 빠짐).
  await first.getByLabel('Paper 01 선택').check();await rows.filter({hasText:'Paper 02'}).getByLabel('Paper 02 선택').check();
  const bar=page.getByRole('toolbar',{name:'선택한 논문 처리'});assert.match(await bar.innerText(),/2편 선택/);
  await bar.getByRole('button',{name:/폴더로 옮기기/}).click();await bar.getByRole('menuitem',{name:'Vision'}).click();
  await page.getByRole('link',{name:'Paper 01'}).waitFor({state:'detached'});await bar.waitFor({state:'detached'});
  assert.deepEqual(writes,[{action:'move',items:[{id:'1',folderId:vision},{id:'2',folderId:vision}]}]);
  assert.equal(await page.locator('.folder-entry .folder-count').innerText(),'2편');
  // 이 페이지 모두 선택 뒤 휴지통으로 보낸다.
  await page.getByLabel('이 페이지 모두 선택').check();assert.match(await bar.innerText(),/10편 선택/);
  await bar.getByRole('button',{name:'휴지통으로 이동'}).click();await page.getByRole('link',{name:'Paper 03'}).waitFor({state:'detached'});
  assert.deepEqual(writes.at(-1),{action:'trash',ids:['3','4','5','6','7','8','9','10','11','12']});assert.equal(await page.locator('.result-count').innerText(),'13편');
  // 별점은 그 줄만 바꾸고 목록을 다시 받지 않는다. 페이지를 넘겨도 폴더 목록과 태그 목록은 다시 받지 않는다.
  const listCalls=requests.length;await rows.filter({hasText:'Paper 13'}).getByRole('button',{name:'Paper 13 3점'}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('tbody tr')].find(r=>r.textContent.includes('Paper 13'))?.querySelectorAll('.stars svg[style*="fill: var(--accent)"]').length===3);
  assert.deepEqual(writes.at(-1),['PATCH','/api/papers/13',{rating:3}]);assert.equal(requests.length,listCalls);
  const folderCalls=folderRequests.length;await page.getByRole('navigation',{name:'페이지'}).getByRole('button',{name:'2',exact:true}).click();await page.getByRole('link',{name:'Paper 23'}).waitFor();
  assert.equal(folderRequests.length,folderCalls);assert.equal(requests.at(-1).tags,undefined);
});

test('link collection adds pasted lines, groups links by day, links saved PDFs and deletes a link',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:900}}),calls=[];
  const id=n=>`${String(n).padStart(8,'0')}-2222-4333-8444-555555555555`,now=new Date().toISOString(),old='2026-01-02T03:00:00.000Z';
  let links=[{id:id(1),url:'https://old.example/post',title:'Old post',siteName:'Old',createdAt:old,captureItemId:id(9)}];
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(method!=='GET'&&path!=='/api/me/preferences')calls.push([method,path,route.request().postDataJSON()]);
    if(path==='/api/links'&&method==='POST'){links=[{id:id(2),url:'https://a.com/post',title:'',siteName:'',createdAt:now,captureItemId:null},{id:id(3),url:'https://b.dev/notes',title:'',siteName:'',createdAt:now,captureItemId:null},...links];return route.fulfill({json:{added:2,existing:0,noUrl:1}})}
    if(path.startsWith('/api/links/')&&method==='DELETE'){links=links.filter(l=>!path.endsWith(l.id));return route.fulfill({status:204})}
    const listed=libraryRoute(route);if(listed)return listed;
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/links'?links:path==='/api/links/count'?{count:links.length}:{}})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  // 링크는 사이드바가 아니라 `나중에 볼 문서`의 `링크` 탭에 있고, 탭에 링크 수가 보인다. 붙여 넣기 칸은 `+ 링크 추가`로 펼친다.
  assert.equal(await page.locator('.library-nav').getByRole('button',{name:'링크 모음'}).count(),0);
  await page.locator('.library-nav').getByRole('button',{name:'나중에 볼 문서'}).click();
  const linkTab=page.getByRole('tab',{name:/링크/});await linkTab.locator('.tab-count',{hasText:'1'}).waitFor();assert.equal(await page.getByRole('tab',{name:'문서'}).getAttribute('aria-selected'),'true');
  await linkTab.click();assert.equal(await page.getByLabel('추가할 링크').count(),0);await page.getByRole('button',{name:'+ 링크 추가'}).click();
  // 주소가 든 줄 수만큼 버튼에 보이고, 결과를 알린다.
  await page.getByLabel('추가할 링크').fill('https://a.com/post\n메모만 있는 줄\nhttps://b.dev/notes');
  await page.getByRole('button',{name:'2개 추가'}).click();await page.getByRole('status').filter({hasText:'2개 추가, 1줄은 주소가 없어 건너뜀'}).waitFor();
  await linkTab.locator('.tab-count',{hasText:'3'}).waitFor();assert.equal(await page.getByLabel('추가할 링크').count(),0);
  assert.deepEqual(calls[0],['POST','/api/links',{text:'https://a.com/post\n메모만 있는 줄\nhttps://b.dev/notes'}]);
  // 날짜별로 묶고, 제목이 없으면 주소와 도메인을 보인다. 제목은 원본을 새 탭으로 열고, 캡처가 있으면 문서로 이어진다.
  assert.deepEqual(await page.locator('.link-day h3').allTextContents(),['오늘','2026년 1월 2일']);
  const first=page.locator('.link-day li').first();assert.equal(await first.locator('.link-title').innerText(),'https://a.com/post');assert.equal(await first.locator('.link-site').innerText(),'a.com');
  assert.equal(await first.locator('.link-title').getAttribute('target'),'_blank');
  const saved=page.getByRole('link',{name:'PDF로 저장한 문서 열기'});assert.equal(await saved.getAttribute('href'),`/paper/${id(9)}`);assert.equal((await saved.innerText()).trim(),'');
  // 검색과 삭제
  await page.getByLabel('링크 검색').fill('old');assert.equal(await page.locator('.link-day li').count(),1);await page.getByLabel('링크 검색').fill('');
  await page.getByRole('button',{name:'https://b.dev/notes 링크 삭제'}).click();await page.locator('.link-title',{hasText:'b.dev'}).waitFor({state:'detached'});
  assert.deepEqual(calls.at(-1),['DELETE',`/api/links/${id(3)}`,null]);await linkTab.locator('.tab-count',{hasText:'2'}).waitFor();
  // 문서 탭으로 돌아가면 툴바와 `논문 추가`가 다시 보인다.
  await page.getByRole('tab',{name:'문서'}).click();await page.getByRole('button',{name:'논문 추가'}).waitFor();
});

test('reader paper info uses the library details panel and keeps tags and folders on save',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}}),folder='11111111-2222-4333-8444-555555555555',writes=[];
  // 논문 상세 응답에는 태그·폴더가 없으므로 패널이 따로 불러와야 저장할 때 지워지지 않는다.
  const paper={id:'1',title:'Reader paper',has_pdf:true,rating:0,note:'',text:'',created_at:'2026-01-01'};
  const info={doi:'10.1000/xyz',arxiv_id:'1512.03385',openalex_id:'https://openalex.org/W1',citation_count:1234,link_status:'linked'};
  await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
    if((method==='PATCH'||method==='PUT')&&!path.startsWith('/api/me'))writes.push([method,path,route.request().postDataJSON()]);
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/me/preferences'?{'reader.panel':'info','reader.open':true}:path==='/api/papers/1'?paper
      :path==='/api/papers/1/organization'?{folders:[folder],tags:['kept']}:path==='/api/folders'?[{id:folder,name:'Vision',parent_id:null}]:path==='/api/papers/1/metadata'?{metadata:null,info}
      :path.endsWith('/summary')?{short_summary:'',summary:'',keywords:[]}:path==='/api/config'?{ai:false}:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);
  const panel=page.locator('.assistant-panel .paper-details');await panel.waitFor();
  assert.deepEqual(await panel.locator('.tag-input .tag-text').allTextContents(),['kept']);
  assert.equal(await panel.locator('.folder-select .dropdown-label').textContent(),'Vision');
  await panel.getByRole('link',{name:'10.1000/xyz'}).waitFor();assert.ok((await panel.locator('.paper-ids').textContent()).includes('1,234'));
  assert.equal(await panel.getByRole('link',{name:'논문 보기'}).count(),0);assert.equal(await page.getByRole('button',{name:'노트',exact:true}).count(),0);
  await panel.getByRole('radio',{name:'3점'}).click();await panel.getByRole('button',{name:'저장'}).click();
  await panel.getByRole('button',{name:'저장'}).waitFor({state:'detached'});
  assert.deepEqual(writes,[['PATCH','/api/papers/1',{title:'Reader paper',note:'',rating:3}],['PUT','/api/papers/1/organization',{folders:[folder],tags:['kept']}]]);
});

test('a saved right notes panel from before opens the AI panel instead',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}}),saved=[];
  const paper={id:'1',title:'Reader paper',has_pdf:true,rating:0,note:'',text:'',created_at:'2026-01-01'};
  await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
    if(path==='/api/me/preferences'&&route.request().method()!=='GET')saved.push(route.request().postDataJSON());
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/me/preferences'?{'reader.panel':'notes','reader.open':true}:path==='/api/papers/1'?paper
      :path.endsWith('/summary')?{short_summary:'짧은 요약',summary:'',keywords:[]}:path==='/api/config'?{ai:false}:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);
  await page.getByRole('heading',{name:'3줄 요약'}).waitFor();
  assert.equal(await page.locator('.assistant-panel textarea.note').count(),0);
});

test('paper tone and brightness follow the account preference and save changes',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}}),saved={};
  const paper={id:'1',title:'Reader paper',has_pdf:true,rating:0,note:'',text:'',created_at:'2026-01-01'};
  await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
    if(path==='/api/me/preferences'&&route.request().method()!=='GET'){Object.assign(saved,route.request().postDataJSON());return route.fulfill({json:{}})}
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/me/preferences'?{'reader.paperTone':true,'reader.paperBrightness':50}:path==='/api/papers/1'?paper
      :path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);
  await page.locator('#page-1 canvas').first().waitFor();
  // 계산된 배경색을 1px 캔버스에 칠해 rgb 값으로 읽는다(color-mix 결과는 브라우저가 rgb가 아닌 형식으로 돌려줄 수 있음).
  const tone=()=>page.locator('#page-1 .page').evaluate(el=>{const c=document.createElement('canvas').getContext('2d');c.fillStyle=getComputedStyle(el).backgroundColor;c.fillRect(0,0,1,1);return [...c.getImageData(0,0,1,1).data.slice(0,3)]});
  const near=(actual,expected)=>assert.ok(actual.every((v,i)=>Math.abs(v-expected[i])<=1),`${actual} vs ${expected}`);
  near(await tone(),[122,118,108]);
  await page.getByRole('button',{name:'지면 색과 밝기'}).click();
  const dialog=page.getByRole('dialog',{name:'지면 색과 밝기'});
  await dialog.getByRole('checkbox',{name:'종이색'}).uncheck();
  near(await tone(),[128,128,128]);
  await dialog.getByRole('slider').fill('5');
  near(await tone(),[13,13,13]);
  await dialog.getByRole('slider').fill('100');
  near(await tone(),[255,255,255]);
  await page.keyboard.press('Escape');assert.equal(await dialog.count(),0);
  await page.waitForTimeout(1300);
  assert.equal(saved['reader.paperTone'],false);assert.equal(saved['reader.paperBrightness'],100);
});

test('PDF selection reader pen strokes save, survive reload, and can be erased',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1024,height:768}}),strokes=[];let fail=true;
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
    if(path.endsWith('/ink')){if(method==='GET')return route.fulfill({json:strokes});if(fail){fail=false;return route.fulfill({status:500,json:{error:'failed'}})}const {id,page,points,color,width,tool}=route.request().postDataJSON(),stroke={id,page,points,color,width,tool};strokes.push(stroke);return route.fulfill({json:stroke})}
    if(path.startsWith('/api/ink/')&&method==='DELETE'){const i=strokes.findIndex(s=>s.id===path.split('/').pop());if(i>=0)strokes.splice(i,1);return route.fulfill({status:204})}
    if(path.endsWith('/ink/replace')){const {remove,add}=route.request().postDataJSON();for(const id of remove)strokes.splice(strokes.findIndex(s=>s.id===id),1);strokes.push(...add);return route.fulfill({status:204})}
    const paper={id:'1',title:'Fixture',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1'?paper:path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:[]});
  });
  const url=`http://127.0.0.1:${server.httpServer.address().port}/paper/1`;await page.goto(url);await page.locator('#page-1 .textLayer span').first().waitFor();
  await page.getByRole('button',{name:'필기',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'문서 검색'}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'영역을 골라 설명'}).isDisabled(),true);
  await page.getByRole('button',{name:'빨강 펜'}).click();await page.getByRole('button',{name:'굵기 5'}).click();
  const draw=async (a,b)=>page.locator('#page-1 .pdf-ink').evaluate((el,{a,b})=>{const r=el.getBoundingClientRect(),send=(type,p)=>el.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:1,pointerType:'pen',pressure:type==='pointerup'?0:.7,button:0,buttons:type==='pointerup'?0:1,clientX:r.left+r.width*p[0],clientY:r.top+r.height*p[1]}));el.parentElement.setPointerCapture=()=>{};send('pointerdown',a);send('pointermove',b);send('pointerup',b)},{a,b});
  await draw([.2,.2],[.3,.3]);
  await page.getByRole('button',{name:'필기 저장 재시도'}).click();await page.waitForFunction(()=>!document.body.textContent.includes('필기 저장 재시도'));assert.equal(strokes.length,1);assert.equal(strokes[0].color,'#d32f2f');assert.equal(strokes[0].width,5);assert.ok(strokes[0].points.every(p=>Math.abs(p[2]-.7)<.001));
  // PDF에 펜을 대면 도구 창이 접히고, 툴바의 필기 버튼으로 다시 펼친다.
  assert.equal(await page.getByRole('group',{name:'필기 도구'}).count(),0);await page.getByRole('button',{name:'필기 도구 펼치기'}).click();
  // 필압을 끄면 같은 선(압력 0.7)이 기준 굵기로 다시 그려진다.
  const penLine=page.locator('#page-1 .pdf-ink .ink-line').first(),withPressure=await penLine.getAttribute('d');
  await page.getByRole('button',{name:'필압'}).click();assert.notEqual(await penLine.getAttribute('d'),withPressure);await page.getByRole('button',{name:'필압'}).click();assert.equal(await penLine.getAttribute('d'),withPressure);
  // 즐겨 쓰는 펜: 현재 펜(빨강, 굵기 5)을 저장하면 툴바에 생기고, 다른 도구에서 누르면 그 펜으로 돌아온다. 오른쪽 클릭하면 지운다.
  await page.getByRole('button',{name:'현재 펜 저장'}).click();assert.equal(await page.getByRole('button',{name:'현재 펜 저장'}).isDisabled(),true);
  const favorite=page.getByRole('button',{name:'즐겨 쓰는 펜 1, 굵기 5'});assert.equal(await favorite.getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'형광펜',exact:true}).click();assert.equal(await favorite.getAttribute('aria-pressed'),'false');
  await favorite.click();assert.equal(await page.getByRole('button',{name:'빨강 펜'}).getAttribute('aria-pressed'),'true');assert.equal(await page.getByRole('button',{name:'굵기 5',exact:true}).getAttribute('aria-pressed'),'true');
  await favorite.click({button:'right'});await favorite.waitFor({state:'detached'});
  await page.getByRole('button',{name:'형광펜',exact:true}).click();await page.getByRole('button',{name:'분홍 형광펜'}).click();await draw([.2,.4],[.3,.4]);await page.waitForFunction(()=>document.querySelectorAll('#page-1 .ink-line').length===2);await page.waitForTimeout(100);assert.equal(strokes.length,2);assert.equal(strokes[1].tool,'highlighter');
  await page.keyboard.press('Control+z');await page.waitForFunction(()=>document.querySelectorAll('#page-1 .ink-line').length===1);assert.equal(strokes.length,1);
  await page.keyboard.press('Control+Shift+z');await page.waitForFunction(()=>document.querySelectorAll('#page-1 .ink-line').length===2);assert.equal(strokes.length,2);
  await page.reload();await page.locator('#page-1 .ink-line').first().waitFor({state:'attached'});// 형광펜은 텍스트 하이라이트와 같은 색으로 글자 뒤 층(.pdf-ink-marker)에 그린다.
  assert.equal(await page.locator('#page-1 .pdf-ink-marker .ink-line').count(),1);assert.equal(await page.locator('#page-1 .pdf-ink-marker .ink-line').getAttribute('fill'),'#f3a4cf');
  await page.getByRole('button',{name:'필기',exact:true}).click();await page.getByRole('button',{name:'지우개',exact:true}).click();await draw([.25,.1],[.25,.5]);await page.waitForFunction(()=>!document.querySelector('#page-1 .ink-line'));assert.equal(strokes.length,0);
  // 그은 채 멈추면 시작점부터 직선이 되고, 이후 움직임은 끝점만 옮긴다.
  const pen=(type,p,buttons)=>page.locator('#page-1 .pdf-ink').evaluate((el,{type,p,buttons})=>{const r=el.getBoundingClientRect();el.parentElement.setPointerCapture=()=>{};el.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:2,pointerType:'pen',pressure:buttons?.5:0,button:type==='pointermove'?-1:buttons&2?2:0,buttons,clientX:r.left+r.width*p[0],clientY:r.top+r.height*p[1]}))},{type,p,buttons});
  await page.getByRole('button',{name:'필기 도구 펼치기'}).click();await page.getByRole('button',{name:'펜',exact:true}).click();
  await pen('pointerdown',[.1,.6],1);for(const p of [[.15,.65],[.2,.6],[.3,.62]])await pen('pointermove',p,1);await page.waitForTimeout(700);await pen('pointermove',[.4,.6],1);await pen('pointerup',[.4,.6],0);
  await page.waitForFunction(()=>document.querySelectorAll('#page-1 .ink-line').length===1);await page.waitForTimeout(100);
  assert.equal(strokes.length,1);assert.equal(strokes[0].points.length,2);assert.deepEqual(strokes[0].points.map(p=>p.slice(0,2).map(v=>Math.round(v*100))),[[10,60],[40,60]]);
  // 펜 옆 버튼(S펜)을 누른 채 그으면 펜 모드에서도 지우개로 동작하고, 저장되는 선이 없다.
  await pen('pointerdown',[.25,.5],3);await pen('pointermove',[.25,.7],3);await pen('pointerup',[.25,.7],2);
  await page.waitForFunction(()=>!document.querySelector('#page-1 .ink-line'));await page.waitForTimeout(100);assert.equal(strokes.length,0);
  // 올가미: 선 하나를 둘러 고르고, 색 바꾸기·옮기기·크기 조절·복사·붙여 넣기·지우기를 하고 실행 취소로 되돌린다.
  const drawPen=async(...pts)=>{await pen('pointerdown',pts[0],1);for(const p of pts.slice(1))await pen('pointermove',p,1);await pen('pointerup',pts.at(-1),0)};
  const ink=()=>page.waitForTimeout(150),stroke=()=>strokes.find(s=>s.tool==='pen'&&s.points[0][1]<.5),box=s=>[Math.min(...s.points.map(p=>p[0])),Math.min(...s.points.map(p=>p[1])),Math.max(...s.points.map(p=>p[0])),Math.max(...s.points.map(p=>p[1]))];
  await drawPen([.1,.2],[.15,.22],[.2,.25]);await drawPen([.6,.6],[.65,.62],[.7,.65]);await ink();assert.equal(strokes.length,2);
  await page.getByRole('button',{name:'필기 도구 펼치기'}).click();await page.getByRole('button',{name:'올가미'}).click();
  await drawPen([.05,.15],[.3,.15],[.3,.3],[.05,.3]);const bar=page.getByRole('toolbar',{name:'고른 필기'});await bar.waitFor();
  await bar.getByRole('button',{name:'고른 펜 선 초록'}).click();await ink();assert.equal(strokes.length,2);assert.equal(stroke().color,'#15803d');
  const before=box(stroke());await drawPen([.15,.22],[.2,.27],[.25,.32]);await ink();const after=box(stroke());
  assert.ok(Math.abs(after[0]-before[0]-.1)<.002&&Math.abs(after[1]-before[1]-.1)<.002,`${before} → ${after}`);
  const width=stroke().width;await drawPen([after[2],after[3]],[after[2]+.05,after[3]+.04],[after[2]+.1,after[3]+.08]);await ink();assert.ok(stroke().width>width*1.3,`${width} → ${stroke().width}`);assert.ok(Math.abs(box(stroke())[0]-after[0])<.002);
  // Esc는 먼저 선택만 푼다(필기 모드는 유지).
  await page.keyboard.press('Escape');await bar.waitFor({state:'detached'});assert.equal(await page.getByRole('button',{name:'문서 검색'}).isDisabled(),true);
  await drawPen([.02,.02],[.5,.02],[.5,.5],[.02,.5]);await bar.waitFor();
  await page.keyboard.press('Control+c');await page.keyboard.press('Control+v');await ink();assert.equal(strokes.length,3);
  await page.keyboard.press('Delete');await ink();assert.equal(strokes.length,2);
  await page.keyboard.press('Control+z');await ink();assert.equal(strokes.length,3);await page.keyboard.press('Control+z');await ink();assert.equal(strokes.length,2);
  // Esc: 도구 창이 열려 있으면 접고, 접힌 상태에서 한 번 더 누르면 필기 모드를 끝낸다.
  await page.getByRole('button',{name:'필기 도구 펼치기'}).click();await page.getByRole('group',{name:'필기 도구'}).waitFor();
  await page.keyboard.press('Escape');await page.getByRole('group',{name:'필기 도구'}).waitFor({state:'detached'});assert.equal(await page.getByRole('button',{name:'문서 검색'}).isDisabled(),true);
  await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.pdf-ink.editing'));assert.equal(await page.getByRole('button',{name:'문서 검색'}).isDisabled(),false);
  await page.getByRole('button',{name:'배율 자동'}).click();await page.getByRole('menuitemradio',{name:'400%'}).click();await page.waitForFunction(()=>document.querySelector('#page-1').getBoundingClientRect().width>612*3.9);
});

test('PDF selection touch gestures in ink mode pan and pinch without drawing',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:700,height:700},hasTouch:true}),page=await context.newPage();
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});const paper={id:'1',title:'Fixture',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1'?paper:path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:[]})});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);await page.locator('#page-1 .textLayer span').first().waitFor();
  await page.getByRole('button',{name:'필기',exact:true}).click();const ink=page.locator('#page-1 .pdf-ink'),b=await ink.boundingBox(),cdp=await context.newCDPSession(page),scroller=page.locator('.pdf-scroll');
  const send=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
  const x=b.x+b.width/2,y=Math.min(b.y+b.height/2,500);
  await page.getByRole('button',{name:'필기 도구 최소화'}).click();
  const textTarget=page.locator('#page-1 .textLayer span').nth(1),textBox=await textTarget.boundingBox();
  assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('.textLayer')!==null,{x:textBox.x+textBox.width/2,y:textBox.y+textBox.height/2}),true);
  const palmScroll=await scroller.evaluate(el=>{const target=el.querySelector('.pdf-ink'),rect=target.getBoundingClientRect(),x=rect.left+50,y=rect.top+120,t=(cy)=>new Touch({identifier:7,target,clientX:x,clientY:cy});el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'pen',pointerId:19}));target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[t(y)]}));target.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[t(y-80)]}));const position=el.scrollTop;target.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[t(y-80)]}));window.dispatchEvent(new PointerEvent('pointerup',{pointerType:'pen',pointerId:19}));return position});assert.equal(palmScroll,0);
  await send('touchStart',[{x,y,id:1}]);await send('touchMove',[{x,y:y-100,id:1}]);
  assert.ok(await scroller.evaluate(el=>el.scrollTop)>50);await send('touchEnd',[]);
  await scroller.evaluate(el=>{el.scrollTop=0});const before=await page.locator('#page-1').evaluate(el=>el.getBoundingClientRect().width);
  await send('touchStart',[{x:x-30,y,id:1},{x:x+30,y,id:2}]);await send('touchMove',[{x:x-70,y,id:1},{x:x+70,y,id:2}]);
  const during=await page.locator('#page-1').evaluate(el=>el.getBoundingClientRect().width);assert.ok(during>before*1.8,`${before} -> ${during}`);
  await send('touchEnd',[{x:x-70,y,id:1}]);await page.waitForFunction(width=>document.querySelector('#page-1').getBoundingClientRect().width>width*1.8,before);
  const beforePan=await scroller.evaluate(el=>el.scrollTop);await send('touchMove',[{x:x+70,y:y-50,id:2}]);assert.ok(await scroller.evaluate(el=>el.scrollTop)>beforePan+25);await send('touchEnd',[]);
  assert.equal(await page.locator('#page-1 .ink-line').count(),0);
});

test('page coordinate conversion accounts for the displayed transform',async()=>{
  const {pagePoint}=await import('../src/pdfCoordinates.js');
  const element={getBoundingClientRect:()=>({left:20,top:30,width:400,height:600})};
  assert.deepEqual(pagePoint(element,120,180,200,300),{x:50,y:75});
  assert.deepEqual(pagePoint(element,-100,900,200,300),{x:0,y:300});
});

test('user page replaces the sidebar items, saves profile, plan, theme and remembered settings, shows usage, exports and deletes the account',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1280,height:900}});
  const ai={mode:'free',planEnabled:false,keyHint:null,credits:0,monthCredits:0,freeUsed:6,freeLimit:50,canStoreKeys:true},sent=[],base=`http://127.0.0.1:${server.httpServer.address().port}`;
  let profile={displayName:'',birthYear:null,researchField:'',careerStage:null,answerLevel:null,bio:'',currentWork:'',interests:[],systemPrompt:''};
  const fiveDaysAgo=new Date(Date.now()-5*86400000-3600000).toISOString();
  const usage={entries:[{at:'2026-11-16T05:02:00Z',kind:'usage',mode:'byok',feature:'ask',credits:null,balanceAfter:null},{at:'2026-11-16T04:55:00Z',kind:'usage',mode:'plan',feature:'layout-translation',credits:-38,balanceAfter:62},{at:'2026-11-15T00:12:00Z',kind:'grant',mode:'plan',feature:null,credits:100,balanceAfter:100}],freeDays:[{day:'2026-11-16',credits:6}],freeLimit:50};
  await page.route('**/api/**',async route=>{
    const request=route.request(),address=new URL(request.url()),path=address.pathname,body=request.postDataJSON?.(),method=request.method();
    if(path==='/api/me')return method==='DELETE'?(sent.push(['delete',body]),route.fulfill({status:204})):route.fulfill({json:{email:'reader@example.com',name:'Reader',profile,ai}});
    if(path==='/api/me/profile'){sent.push(['profile',body]);profile=body;return route.fulfill({json:body})}
    if(path==='/api/me/ai'){sent.push(['ai',body]);Object.assign(ai,{planEnabled:body.planEnabled,mode:body.planEnabled?'plan':'free',credits:1234});return route.fulfill({json:ai})}
    if(path==='/api/me/usage')return route.fulfill({json:usage});
    if(path==='/api/me/preferences'){if(method==='GET')return route.fulfill({json:{'library.sort':'title'}});sent.push(['prefs',method,body??null]);return method==='DELETE'?route.fulfill({status:204}):route.fulfill({json:body})}
    const trashed=[{id:'9',title:'Trashed paper',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01',deleted_at:fiveDaysAgo}];
    if(path==='/api/papers'&&address.searchParams.get('trash')==='1')return route.fulfill({json:trashed});
    const listed=libraryRoute(route,trashed);if(listed)return listed;
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:[]});
  });
  page.on('dialog',dialog=>dialog.accept());
  await page.goto(base+'/');
  // 기억한 정렬을 첫 화면부터 쓰고, 바꾸면 1초 뒤 계정에 저장한다.
  const entry=page.getByRole('button',{name:'사용자 페이지'});await entry.waitFor();
  assert.match(await page.locator('.library-toolbar').textContent(),/제목 순/);
  await page.getByRole('button',{name:/^정렬:/}).click();await page.getByRole('menuitemradio',{name:'추가한 순'}).click();
  await page.waitForTimeout(1300);
  assert.deepEqual(sent.find(x=>x[0]==='prefs'),['prefs','PUT',{'library.sort':'added'}]);
  // 사이드바 아래쪽에는 사용자 버튼 하나만 있다.
  for(const name of ['로그아웃','휴지통','다크 모드','라이트 모드'])assert.equal(await page.locator('.library-nav').getByRole('button',{name,exact:true}).count(),0);
  assert.match(await entry.textContent(),/reader@example.com/);
  await entry.click();await page.getByRole('heading',{name:'사용자 페이지'}).waitFor();
  for(const name of ['프로필','AI 이용','화면','데이터','휴지통','계정'])await page.getByRole('heading',{name,exact:true}).waitFor();
  assert.equal(await page.locator('.library-toolbar').count(),0);
  // 무료: 키 입력란과 오늘 사용량이 보인다.
  await page.getByLabel('OpenAI API 키').waitFor();assert.match(await page.locator('.plan-panel').textContent(),/오늘 사용: 6\/50/);
  // 프로필 저장: 바뀐 값이 있을 때만 저장할 수 있고, 저장하면 사이드바 이름도 바뀐다.
  const save=page.locator('.me-actions .primary');assert.equal(await save.isDisabled(),true);
  await page.locator('.me-field',{hasText:'표시 이름'}).locator('input').fill('연구자');await page.locator('.me-field',{hasText:'출생 연도'}).locator('input').fill('1999');
  await page.locator('.me-field',{hasText:'연구 분야'}).locator('input').fill('자연어처리');await page.locator('.me-field',{hasText:'학위·경력 단계'}).locator('select').selectOption('phd');
  await page.getByRole('group',{name:'답변 수준'}).getByRole('button',{name:'전공'}).click();
  await save.click();await page.getByText('저장됨').waitFor();
  assert.deepEqual(sent.find(x=>x[0]==='profile'),['profile',{displayName:'연구자',birthYear:1999,researchField:'자연어처리',careerStage:'phd',answerLevel:'major',bio:'',currentWork:'',interests:[],systemPrompt:''}]);assert.match(await entry.textContent(),/연구자/);
  // 사용 내역: 본인 키로 쓴 요청도 보이고 크레딧은 비어 있다. 운영자 지급은 +로 보인다.
  await page.getByRole('button',{name:'사용 내역'}).click();const rows=page.locator('.usage tbody tr');await rows.first().waitFor();
  assert.deepEqual(await rows.evaluateAll(trs=>trs.slice(0,3).map(tr=>[...tr.children].slice(1).map(td=>td.textContent))),[['질문','본인 키','—',''],['페이지 번역','크레딧','−38','62'],['운영자 지급','크레딧','+100','100']]);
  // 요금제를 켜면 잔여 크레딧을 보여준다.
  await page.getByRole('switch',{name:'요금제'}).click();await page.getByText('잔여 크레딧').waitFor();
  assert.deepEqual(sent.find(x=>x[0]==='ai'),['ai',{planEnabled:true}]);assert.match(await page.locator('.credit').textContent(),/1,234/);
  // 테마: 다크를 고르면 바로 바뀌고 저장된다. 시스템 설정은 저장한 선택을 지운다. 기억한 화면 설정은 지울 수 있다.
  await page.getByRole('button',{name:'다크'}).click();assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark');assert.equal(await page.evaluate(()=>localStorage.getItem('sunlight-theme')),'dark');
  await page.getByRole('button',{name:'시스템 설정'}).click();assert.equal(await page.evaluate(()=>localStorage.getItem('sunlight-theme')),null);
  await page.getByRole('button',{name:'기본값으로 되돌리기'}).click();await page.getByText('화면 설정을 기본값으로 되돌렸습니다.',{exact:false}).waitFor();assert.ok(sent.some(x=>x[0]==='prefs'&&x[1]==='DELETE'));
  // 내보내기: 세 형식의 내려받기 링크
  assert.deepEqual(await page.locator('.export-list a').evaluateAll(as=>as.map(a=>a.getAttribute('href'))),['/api/me/export?format=bib','/api/me/export?format=md','/api/me/export?format=json']);
  // 계정 삭제: 이메일을 그대로 입력해야 누를 수 있다.
  await page.getByRole('button',{name:'계정 삭제'}).click();const confirm=page.getByRole('dialog',{name:'계정을 삭제할까요?'});await confirm.waitFor();
  const remove=confirm.getByRole('button',{name:'영구 삭제'});assert.equal(await remove.isDisabled(),true);
  await confirm.locator('input').fill('other@example.com');assert.equal(await remove.isDisabled(),true);
  await confirm.getByRole('button',{name:'취소'}).click();await confirm.waitFor({state:'detached'});
  // 휴지통 열기는 라이브러리의 휴지통 목록으로 가고, 자동 삭제까지 남은 날을 보여준다.
  await page.getByRole('button',{name:'휴지통 열기'}).click();await page.getByRole('heading',{name:'휴지통',exact:true}).waitFor();
  await page.getByText('25일 후 삭제').waitFor();assert.match(await page.locator('.table-wrap thead').textContent(),/자동 삭제/);
  // /me 주소로 바로 열고, 이메일을 맞게 넣으면 계정을 지운 뒤 첫 화면으로 간다.
  await page.goto(base+'/me');await page.getByRole('heading',{name:'사용자 페이지'}).waitFor();
  await page.getByRole('button',{name:'계정 삭제'}).click();await page.getByRole('dialog').locator('input').fill(' Reader@example.com ');
  await page.getByRole('button',{name:'영구 삭제'}).click();await page.waitForURL(base+'/');
  assert.deepEqual(sent.find(x=>x[0]==='delete'),['delete',{confirmEmail:' Reader@example.com '}]);
});

test('PDF selection delayed summary does not replace the newly opened paper summary',async t=>{
 const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});
 await server.listen();t.after(()=>server.close());
 const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1280,height:800}});let release,started;const gate=new Promise(r=>release=r),requestStarted=new Promise(r=>started=r);
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/papers/1/summary'){started();await gate;return route.fulfill({json:{short_summary:'오래된 A 요약',summary:'오래된 A 본문',keywords:['이전키워드']}})}
  if(path==='/api/papers/2/summary')return route.fulfill({json:{short_summary:'새로운 B 요약',summary:'새로운 B 본문',keywords:['새키워드']}});
  if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
  if(/^\/api\/papers\/[12]$/.test(path)){const id=path.split('/').pop();return route.fulfill({json:{id,title:`Paper ${id}`,has_pdf:true,tags:[],folders:[],text:'',rating:0}})}
  const data=path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/config'?{ai:false}:path.endsWith('/figure-explanations')?{}:[];
  return route.fulfill({json:data});
 });
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/paper/1`);await requestStarted;
 await page.evaluate(()=>{history.pushState({},'', '/paper/2');dispatchEvent(new PopStateEvent('popstate'))});
 await page.getByText('새로운 B 요약',{exact:false}).first().waitFor();release();
 await page.waitForTimeout(200);assert.equal(await page.getByText('오래된 A 요약',{exact:false}).count(),0);assert.ok(await page.getByText('새로운 B 요약',{exact:false}).count());
});

test('shared paper link is copied only for public arXiv papers and lets the receiver add it to their library',async t=>{
  const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1280,height:800}}),base=`http://127.0.0.1:${server.httpServer.address().port}`;await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:base});
  const page=await context.newPage(),version='22222222-3333-4444-8555-666666666666',papers={1:{origin:'arxiv',shared_version_id:version},2:{origin:'upload',shared_version_id:'33333333-3333-4444-8555-666666666666'}},adds=[];
  await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname,method=route.request().method(),id=path.split('/')[3];
    if(path.endsWith('/file'))return route.fulfill({body:fixturePdf(),contentType:'application/pdf'});
    if(path===`/api/shared/${version}`){if(method==='POST'){adds.push(version);return route.fulfill({status:201,json:{id:'7',title:'Shared title',has_pdf:true}})}return route.fulfill({json:{title:'Shared title',arxivId:'2101.00001',itemId:null}})}
    return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/me/preferences'?{'reader.panel':'info','reader.open':true}:/^\/api\/papers\/\d$/.test(path)?{id,title:`Paper ${id}`,has_pdf:true,rating:0,note:'',text:'',created_at:'2026-01-01',...papers[id]}
      :path.endsWith('/organization')?{folders:[],tags:[]}:path.endsWith('/summary')?{short_summary:'',summary:'',keywords:[]}:path==='/api/config'?{ai:false}:[]})});
  // 공용 arXiv 논문은 공유 링크를 복사하고, 직접 올린 PDF에는 버튼이 없다.
  await page.goto(`${base}/paper/1`);const panel=page.locator('.assistant-panel .paper-details');await panel.waitFor();
  await panel.getByRole('button',{name:'공유 링크 복사'}).click();await panel.getByRole('button',{name:'링크를 복사했습니다'}).waitFor();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),`${base}/shared/${version}`);
  await page.goto(`${base}/paper/2`);await panel.waitFor();await panel.getByRole('textbox',{name:'제목'}).waitFor();assert.equal(await panel.getByRole('button',{name:'공유 링크 복사'}).count(),0);
  // 받은 사람은 제목을 보고 자기 서재에 추가한 뒤 바로 연다.
  await page.goto(`${base}/shared/${version}`);await page.getByRole('heading',{name:'Shared title'}).waitFor();
  await page.getByRole('button',{name:'내 서재에 추가하고 열기'}).click();await page.waitForURL(`${base}/paper/7`);assert.deepEqual(adds,[version]);
});

const rect=(page,y,w=.75)=>({page,x:60/612,y:(792-y-10)/792,w,h:14/792});
const paragraphs=[['This abstract presents a new model with reliable experimental evidence.',1,710,'s0'],['The first paragraph describes the research problem in considerable detail.',1,630,'s1'],['Another paragraph provides the context and supporting evidence for our method.',1,590,'s1'],['These details explain how the method handles the difficult cases correctly.',2,710,'s2'],['The model reaches 93.5 percent accuracy in the experiment [7].',2,620,'s3']].map(([text,page,y,section],i)=>({id:`p${i}`,text,rects:[rect(page,y)],section}));
const structure={version:'fixture-v1',paragraphs,sections:[['Abstract',1,740,0,1],['1 Introduction',1,660,1,4],['1.1 Details',2,740,3,4],['2 Results',2,650,4,5]].map(([title,page,y,start,end],i)=>({id:`s${i}`,title,level:i===2?2:1,start,end,rects:[rect(page,y,.3)]}))};

test('PDF selection paragraph and section buttons are explicit, stop/resume preserves results and mobile selection keeps the PDF position',async t=>{
 const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[(await import('@vitejs/plugin-react')).default()]});await server.listen();t.after(()=>server.close());
 const browser=await chromium.launch({headless:true,chromiumSandbox:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(10000);page.on('pageerror',e=>console.error('PAGE ERROR',e.message));
 let posts=0,done=0,explained=0,release;const gate=new Promise(r=>release=r);
 const state=(target,action)=>({target,action,title:'1 Introduction',total:action==='translate'?3:2,done:action==='translate'?done:explained,complete:action==='translate'?done===3:explained===2,paragraphs:['p1','p2','p3'],results:action==='translate'?paragraphs.slice(1,1+done).map((p,i)=>({id:p.id,text:`문단 ${i+1} 번역 결과입니다.`})):[],text:action==='explain'&&explained===2?'전체 섹션 논지의 설명입니다. [근거](#reading-p1)':''});
 await page.route('**/api/**',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  if(path.endsWith('/file'))return route.fulfill({body:readingPdf(),contentType:'application/pdf'});
  if(path.endsWith('/reading')){
   if(req.method()==='GET')return route.fulfill({json:url.searchParams.has('target')?state(url.searchParams.get('target'),url.searchParams.get('action')):structure});
   const {target,action}=req.postDataJSON();posts++;
   if(action==='translate'){if(done===1)await gate;done++}else explained++;
   return route.fulfill({json:state(target,action)});
  }
  const paper={id:'1',title:'Reading fixture',has_pdf:true,rating:0,tags:[],folders:[],note:'',text:'',created_at:'2026-01-01'};
  return route.fulfill({json:path==='/api/auth/session'?{user:{id:'1'}}:path==='/api/papers/1'?paper:path.endsWith('/summary')?{keywords:[]}:path==='/api/config'?{ai:false}:[]});
 });
 const url=`http://127.0.0.1:${server.httpServer.address().port}/paper/1`;await page.goto(url);await page.locator('#page-1 .textLayer span').first().waitFor();
 await page.getByRole('button',{name:'1 Introduction 전체 번역',exact:true}).waitFor();assert.equal(posts,0);assert.equal(await page.locator('.page-translate').count(),0);
 await page.getByRole('button',{name:'1 Introduction 전체 번역',exact:true}).click();await page.getByText('문단 1 번역 결과입니다.',{exact:true}).waitFor();await page.getByRole('button',{name:'중지',exact:true}).click();release();await page.waitForTimeout(100);assert.equal(posts,2);
 await page.getByRole('button',{name:'계속하기',exact:true}).click();await page.getByText('문단 3 번역 결과입니다.',{exact:true}).waitFor();assert.equal(posts,3);
 await page.locator('.reading-tabs').getByRole('button',{name:'설명',exact:true}).click();assert.equal(posts,3);await page.getByRole('button',{name:'실행',exact:true}).click();await page.getByText('전체 섹션 논지의 설명입니다.',{exact:false}).waitFor();assert.equal(posts,5);
 await page.screenshot({path:'/tmp/sunlight-reading-desktop.png'});
 await page.reload();await page.getByRole('button',{name:'1 Introduction 전체 번역',exact:true}).click();await page.getByText('문단 3 번역 결과입니다.',{exact:true}).waitFor();assert.equal(posts,5);
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'패널 닫기',exact:true}).click();
 await page.getByRole('button',{name:'문단 선택',exact:true}).click();await page.getByRole('button',{name:'p1 문단 선택',exact:true}).click();await page.getByRole('button',{name:'p1 문단 번역',exact:true}).click();await page.locator('.reading-results').waitFor();assert.equal(posts,5);
 await page.screenshot({path:'/tmp/sunlight-reading-mobile.png'});
});
