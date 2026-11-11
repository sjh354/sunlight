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

test('PDF selection saves and displays highlights and annotations',async t=>{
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
  assert.deepEqual(posts[0].groups.map(g=>[g.page,g.text]),[[1,'Repeated words'],[2,'Another page']]);
  assert.equal(aiRequests,0);
  const overlap=await page.evaluate(()=>{const span=document.querySelectorAll('#page-1 .textLayer span')[1],mark=document.querySelector('#page-1 .highlight'),r=document.createRange();r.selectNodeContents(span);const a=r.getBoundingClientRect(),b=mark.getBoundingClientRect();return Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))/a.width});
  assert.ok(overlap>.98);
  await page.getByRole('button',{name:'확대',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#page-1 .highlight')&&document.querySelectorAll('#page-1 .textLayer span').length>1);
  await page.setViewportSize({width:844,height:390});
  await page.locator('#page-1 .textLayer span').first().waitFor();
  await selectPdf(1,0);await page.getByRole('button',{name:'주석 C'}).click();
  await page.locator('.dialog textarea').fill('주석 내용');await page.getByRole('button',{name:'저장',exact:true}).click();
  await page.locator('#page-1 .annotation-marker').waitFor();
  await page.locator('#page-1 .annotation-marker').click();assert.match(await page.locator('.result-popup').innerText(),/주석 내용/);
});
