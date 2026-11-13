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

test('web capture structure areas replace PDF detection and keep code out of translation',async t=>{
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
 await page.locator('#page-1 .page-translate').click();await page.locator('#page-1 .translated-fragment').first().waitFor();
 assert.ok(segments.some(s=>s.startsWith('Opening paragraph')));assert.equal(segments.filter(s=>s.includes('codeline')||s.includes('Energy equals')).length,0);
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
  const asked=[];
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/file'))return route.fulfill({body:citedPdf(),contentType:'application/pdf'});
    if(path.endsWith('/reference-preview')){asked.push(route.request().postDataJSON());return route.fulfill({json:{found:true,source:'arxiv',title:'Language Modeling Is Compression',authors:['Grégoire Delétang','Anian Ruoss','Joel Veness'],authorCount:12,abstract:'It has long been established that predictive models can be transformed into lossless compressors.',url:'https://arxiv.org/abs/2309.10668'}})}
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
  await page.keyboard.press('Escape');await page.locator('.result-popup').waitFor({state:'detached'});
  await cite.click();await page.locator('.result-popup .reference-title').waitFor();
  await page.mouse.click(30,450);await page.locator('.result-popup').waitFor({state:'detached'});
  // 목차·절 링크는 팝업 없이 그 위치로 이동한다.
  await toc.click();await page.waitForFunction(()=>{const s=document.querySelector('.pdf-scroll').getBoundingClientRect(),p=document.getElementById('page-2').getBoundingClientRect();return Math.abs(p.top-s.top)<60});
  assert.equal(await page.locator('.result-popup').count(),0);assert.equal(asked.length,2);
  // 번호 없는(저자·연도) 참고 문헌도 PDF의 인용 목적지로 목록을 만든다.
  await page.getByRole('button',{name:'인용 관계'}).click();await page.locator('.reference-item').first().waitFor();
  assert.equal(await page.locator('.reference-item').count(),1);assert.match(await page.locator('.reference-item').textContent(),/^Gregoire Deletang.*Language modeling is compression/);
});
