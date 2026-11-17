import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {cpSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {chromium} from 'playwright';

test('web capture extension prints and restores the source page',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'sunlight-extension-test-')),ext=join(dir,'extension'),profile=join(dir,'profile');cpSync(resolve('extension'),ext,{recursive:true});
 // The test server is explicitly granted access so the headless fixture can test the capture worker without a permissions dialog.
 const manifest=JSON.parse(readFileSync(join(ext,'manifest.json')));manifest.host_permissions=['http://127.0.0.1/*'];writeFileSync(join(ext,'manifest.json'),JSON.stringify(manifest));
 let posts=0,bodyBytes=0,fail=false,reply=null,lastBody='';
 const server=createServer(async(req,res)=>{
  if(req.url==='/api/import/web'){const chunks=[];for await(const chunk of req){bodyBytes+=chunk.length;chunks.push(chunk)}lastBody=Buffer.concat(chunks).toString('latin1');posts++;if(reply){const [code,json]=reply;res.writeHead(code,{'content-type':'application/json'});return res.end(JSON.stringify(json))}res.writeHead(fail?500:201,{'content-type':'application/json'});return res.end(JSON.stringify(fail?{error:'저장 실패'}:{status:'created',itemId:'12345678-1234-1234-1234-123456789abc'}));}
  res.writeHead(200,{'content-type':'text/html'});res.end(`<!doctype html><title>Fixture</title><style>header{position:fixed} main{max-width:600px}</style><header>Menu</header><main><article><h1>Fixture</h1><input value="original">${'<p>This is a long paragraph for the web capture fixture. It contains enough words to identify the article reliably.</p>'.repeat(16)}</article></main>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let context;
 try{
  context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,chromiumSandbox:true,viewport:{width:1000,height:700},args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`]});
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');const page=await context.newPage(),url=`http://127.0.0.1:${server.address().port}`;await page.goto(url);await page.locator('input').fill('unsaved');
  const result=await worker.evaluate(async ({url})=>{await chrome.storage.local.set({serviceOrigin:url});const tabs=await chrome.tabs.query({});const tab=tabs.find(t=>t.url===url+'/');await capture(tab.id,'main');return (await chrome.storage.session.get(stateKey(tab.id)))[stateKey(tab.id)]},{url});
  assert.equal(result.stage,'저장됨');assert.equal(posts,1);assert.ok(bodyBytes>1000);
  assert.equal(await page.locator('input').inputValue(),'unsaved');assert.equal(await page.locator('header').evaluate(el=>el.style.display),'');assert.equal(await page.locator('article').evaluate(el=>el.style.maxWidth),'');
  fail=true;const failed=await worker.evaluate(async ({url})=>{const tab=(await chrome.tabs.query({})).find(t=>t.url===url+'/');await capture(tab.id,'full');return (await chrome.storage.session.get(stateKey(tab.id)))[stateKey(tab.id)]},{url});
  assert.equal(failed.stage,'실패');assert.equal(await page.locator('input').inputValue(),'unsaved');assert.equal(await page.locator('header').evaluate(el=>el.style.display),'');
  // Cancelling while the PDF is printed restores the page, uploads nothing and releases the debugger for the next capture.
  fail=false;const before=posts;
  const cancelled=await worker.evaluate(async ({url})=>{const tab=(await chrome.tabs.query({})).find(t=>t.url===url+'/');const once=changes=>{if(changes[stateKey(tab.id)]?.newValue?.stage!=='PDF 생성 중')return;chrome.storage.onChanged.removeListener(once);cancelCapture()};chrome.storage.onChanged.addListener(once);await capture(tab.id,'main');return (await chrome.storage.session.get(stateKey(tab.id)))[stateKey(tab.id)].stage},{url});
  assert.equal(cancelled,'취소됨');assert.equal(posts,before);assert.equal(await page.locator('input').inputValue(),'unsaved');assert.equal(await page.locator('header').evaluate(el=>el.style.display),'');assert.equal(await page.locator('article').evaluate(el=>el.style.maxWidth),'');
  const again=await worker.evaluate(async ({url})=>{const tab=(await chrome.tabs.query({})).find(t=>t.url===url+'/');await capture(tab.id,'main');return (await chrome.storage.session.get(stateKey(tab.id)))[stateKey(tab.id)]},{url});
  assert.equal(again.stage,'저장됨',again.error);assert.equal(posts,before+1);
  // 같은 주소 항목을 바꾸면 하이라이트 등이 지워지는 경우: 서버가 확인을 요청하면 '확인 필요'로 두고, 바꾸기를 고르면 mode=replace로 다시 저장해 '업데이트됨'이 된다.
  const item='12345678-1234-1234-1234-123456789abc';reply=[409,{status:'confirm',itemId:item,marks:{highlights:2,annotations:0,ink:1,figures:0}}];
  const confirm=await worker.evaluate(async ({url})=>{const tab=(await chrome.tabs.query({})).find(t=>t.url===url+'/');await capture(tab.id,'main');return (await chrome.storage.session.get(stateKey(tab.id)))[stateKey(tab.id)]},{url});
  assert.equal(confirm.stage,'확인 필요');assert.deepEqual(confirm.marks,{highlights:2,annotations:0,ink:1,figures:0});assert.doesNotMatch(lastBody,/name="mode"/);
  reply=[200,{status:'updated',itemId:item}];
  const updated=await worker.evaluate(async ({url})=>{const tab=(await chrome.tabs.query({})).find(t=>t.url===url+'/');await capture(tab.id,'main','replace');return (await chrome.storage.session.get(stateKey(tab.id)))[stateKey(tab.id)]},{url});
  assert.equal(updated.stage,'업데이트됨');assert.equal(updated.itemId,item);assert.match(lastBody,/name="mode"\r\n\r\nreplace/);reply=null;
  // The popup shows only the active tab's result, and only while that tab stays on the saved address.
  const popup=await context.newPage();await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
  assert.equal(await popup.locator('#status').textContent(),'');assert.equal(await popup.locator('#main').isDisabled(),false);
  const show=async(own,other)=>{await popup.evaluate(async ([own,other])=>{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});await chrome.storage.session.clear();await chrome.storage.session.set({...(own?{['capture:'+tab.id]:{...own,url:own.url??tab.url}}:{}),...(other?{'capture:999999':other}:{})})},[own,other]);await popup.reload();await popup.waitForFunction(()=>document.getElementById('pageTitle').textContent!=='');return popup.locator('#status').textContent()};
  assert.equal(await show({stage:'저장됨',itemId:'12345678-1234-1234-1234-123456789abc',serviceOrigin:url}),'저장됨서재에서 열기');
  assert.equal(await show({stage:'저장됨',itemId:'12345678-1234-1234-1234-123456789abc',serviceOrigin:url,url:url+'/other'}),'');
  assert.equal(await show(null,{stage:'PDF 생성 중',url:url+'/'}),'다른 탭에서 저장 중입니다.');assert.equal(await popup.locator('#main').isDisabled(),true);
  assert.equal(await show({stage:'확인 필요',itemId:'12345678-1234-1234-1234-123456789abc',marks:{highlights:2,annotations:0,ink:1,figures:0},serviceOrigin:url,scope:'main'}),'이미 저장한 페이지입니다. 새 캡처로 바꾸면 하이라이트 2개, 필기 1개가 지워집니다. 노트·태그·폴더·별점·AI 대화는 그대로 남습니다.서재에서 열기바꾸기따로 저장');
 }finally{await context?.close();await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})}
});

test('web capture extension uploads with a real session into an isolated database',{skip:!process.env.SUNLIGHT_TEST_POSTGRES},async()=>{
 const {randomUUID}=await import('node:crypto'),{default:pg}=await import('pg');
 const {applySchema}=await import('../server/db/schema.js'),{createPostgresApp}=await import('../server/db/app.js');
 const dir=mkdtempSync(join(tmpdir(),'sunlight-extension-e2e-')),ext=join(dir,'extension'),profile=join(dir,'profile');cpSync(resolve('extension'),ext,{recursive:true});
 const manifest=JSON.parse(readFileSync(join(ext,'manifest.json')));manifest.host_permissions=['http://127.0.0.1/*'];writeFileSync(join(ext,'manifest.json'),JSON.stringify(manifest));
 const admin=new pg.Client({connectionString:process.env.SUNLIGHT_TEST_POSTGRES}),target=new URL(process.env.SUNLIGHT_TEST_POSTGRES),name=`sunlight_ext_${process.pid}`;target.pathname=`/${name}`;
 const previous={SUNLIGHT_EXTENSION_ORIGINS:process.env.SUNLIGHT_EXTENSION_ORIGINS,SUNLIGHT_AI:process.env.SUNLIGHT_AI};process.env.SUNLIGHT_EXTENSION_ORIGINS='chrome-extension://ninlemiciglicpikfhikcdljbbckjopg';process.env.SUNLIGHT_AI='false';
 let db,server,context;const fixture=createServer((_req,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end(`<!doctype html><title>Fixture</title><article><h1>Fixture</h1>${'<p>Web capture integration fixture with a long article paragraph to make its content reliably detectable.</p>'.repeat(20)}</article>`)});
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);db=new pg.Pool({connectionString:target.href});await applySchema(db);await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
  let nonce;const client={generateAuthUrl(o){nonce=o.nonce;return `https://accounts.google.com/?state=${o.state}`},async getToken(){return {tokens:{id_token:'fixture'}}},async verifyIdToken(){return {getPayload:()=>({sub:randomUUID(),nonce,name:'test'})}}};
  server=createPostgresApp({pool:db,dataRoot:dir,authOptions:{client,clientId:'test',clientSecret:'test'}}).app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`,site=`http://127.0.0.1:${fixture.address().port}`;
  const login=await fetch(base+'/api/auth/google',{redirect:'manual'}),state=new URL(login.headers.get('location')).searchParams.get('state'),oauth=login.headers.get('set-cookie').split(';')[0];
  const callback=await fetch(`${base}/api/auth/callback?state=${state}&code=fixture`,{redirect:'manual',headers:{cookie:oauth}});assert.equal(callback.status,302);const cookie=callback.headers.getSetCookie().find(x=>x.startsWith('sunlight_session=')).split(';')[0];
  context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,chromiumSandbox:true,viewport:{width:1000,height:700},args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`]});
  await context.addCookies([{name:'sunlight_session',value:cookie.slice('sunlight_session='.length),domain:'127.0.0.1',path:'/',httpOnly:true,sameSite:'Lax'}]);
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),page=await context.newPage();await page.goto(site);
  const captureState=await worker.evaluate(async ({base,site})=>{await chrome.storage.local.set({serviceOrigin:base});const tab=(await chrome.tabs.query({})).find(t=>t.url===site+'/');await capture(tab.id,'main');return (await chrome.storage.session.get(stateKey(tab.id)))[stateKey(tab.id)]},{base,site});
  assert.equal(captureState.stage,'저장됨',captureState.error);
  const item=await fetch(`${base}/api/papers/${captureState.itemId}`,{headers:{cookie}});assert.equal(item.status,200);assert.equal((await item.json()).webCapture.url,site+'/');
  // 아무것도 바뀌지 않은 같은 페이지를 다시 찍으면 구조 정보까지 같아 '변경 없음'이 된다(매번 새 캡처로 바꾸지 않는다).
  const again=await worker.evaluate(async ({site})=>{const tab=(await chrome.tabs.query({})).find(t=>t.url===site+'/');await capture(tab.id,'main');return (await chrome.storage.session.get(stateKey(tab.id)))[stateKey(tab.id)]},{site});
  assert.equal(again.stage,'변경 없음',again.error);assert.equal(again.itemId,captureState.itemId);
  // 링크만 저장: 캡처와 같은 주소 규칙(link-info.js)으로 링크 모음에 넣고, 같은 주소의 캡처가 있으면 `PDF로 저장됨`으로 이어진다.
  const saved=await worker.evaluate(async ({base,site})=>{const tab=(await chrome.tabs.query({})).find(t=>t.url===site+'/');await chrome.scripting.executeScript({target:{tabId:tab.id},files:['link-info.js']});
   const [{result:info}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>window.__sunlightLinkInfo()});
   const post=()=>fetch(`${base}/api/import/link`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(info)}).then(async r=>[r.status,(await r.json()).status]);
   return {info,first:await post(),second:await post()}},{base,site});
  assert.deepEqual(saved.info,{url:site+'/',title:'Fixture',siteName:'127.0.0.1'});assert.deepEqual([saved.first,saved.second],[[201,'created'],[200,'exists']]);
  const links=await(await fetch(`${base}/api/links`,{headers:{cookie}})).json();
  assert.equal(links.length,1);assert.equal(links[0].url,site+'/');assert.equal(links[0].captureItemId,captureState.itemId);
 }finally{
  if(context)await context.close();if(server)await new Promise(r=>server.close(r));await new Promise(r=>fixture.close(r));await db?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;rmSync(dir,{recursive:true,force:true});
 }
});

test('web capture structure maps onto the printed PDF pages',async t=>{
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),{mapWebStructure}=await import('../src/webStructure.js');
 const dir=mkdtempSync(join(tmpdir(),'sunlight-structure-test-')),ext=join(dir,'extension'),profile=join(dir,'profile');cpSync(resolve('extension'),ext,{recursive:true});
 const manifest=JSON.parse(readFileSync(join(ext,'manifest.json')));manifest.host_permissions=['http://127.0.0.1/*'];writeFileSync(join(ext,'manifest.json'),JSON.stringify(manifest));
 const words=['alpha','bravo','charlie','delta','echo','foxtrot','golf','hotel','india','juliet','kilo','lima','mike','november','oscar','papa','quebec','romeo','sierra','tango','uniform','victor','whiskey','xray','yankee','zulu'];
 const paras=(from,to)=>Array.from({length:to-from},(_,k)=>{const i=from+k;return `<p>${words[i]} paragraph number ${i} describes the fixture in enough words to wrap across several printed lines of text, so that each page has many anchors for the mapping between the web layout and the PDF layout.</p>`}).join('');
 const rows=Array.from({length:8},(_,i)=>`<tr><td>model-${i}</td><td>${(80+i/3).toFixed(2)}</td><td>${12+i} ms</td></tr>`).join('');
 const code=Array.from({length:80},(_,i)=>`const value${i} = compute(${i}); // step ${i}`).join('\n');
 const html=`<!doctype html><meta charset="utf-8"><title>Structure fixture</title><style>body{font:16px/1.6 Georgia,serif;margin:0}main{max-width:680px;margin:0 auto;padding:0 16px}
.katex-mathml{position:absolute;clip:rect(1px,1px,1px,1px);height:1px;width:1px;overflow:hidden}.katex-display{display:block;text-align:center;margin:1em 0;font:italic 22px serif}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px}pre{background:#f4f4f4;padding:8px;font:13px/1.4 monospace}</style>
<main><article><h1>Structure fixture article</h1>${paras(0,6)}
<figure><canvas id="chart" width="480" height="260"></canvas><figcaption>Figure 1: Raster chart drawn on a canvas.</figcaption></figure>${paras(6,10)}
<figure><svg width="420" height="220" viewBox="0 0 420 220"><rect x="10" y="10" width="400" height="200" fill="#cde" stroke="#246"/><circle cx="210" cy="110" r="60" fill="#f80"/></svg><figcaption>Figure 2: Vector diagram drawn with SVG.</figcaption></figure>${paras(10,13)}
<span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E = mc^2 + \\sum_i x_i</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">E = mc² + Σ xᵢ</span></span></span>${paras(13,16)}
<table><caption>Table 1: Benchmark results per model.</caption><tr><th>Model</th><th>Accuracy</th><th>Latency</th></tr>${rows}</table>${paras(16,19)}
<pre><code>${code}</code></pre>${paras(19,22)}
<p><img id="photo" width="360" height="200" alt="Photo"></p><p><em>Figure 3. Standalone image with a caption paragraph.</em></p>${paras(22,26)}</article></main>
<script>const draw=(c,color)=>{const x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,c.width,c.height);x.fillStyle='#fff';x.fillRect(20,20,c.width/2,c.height/2)};draw(document.getElementById('chart'),'#3a7');
const off=document.createElement('canvas');off.width=360;off.height=200;draw(off,'#a37');document.getElementById('photo').src=off.toDataURL('image/png')</script>`;
 let upload=null;
 const server=createServer(async(req,res)=>{
  if(req.url==='/api/import/web'){const chunks=[];for await(const chunk of req)chunks.push(chunk);upload=await new Response(Buffer.concat(chunks),{headers:{'content-type':req.headers['content-type']}}).formData();res.writeHead(201,{'content-type':'application/json'});return res.end(JSON.stringify({status:'created',itemId:'12345678-1234-1234-1234-123456789abc'}))}
  res.writeHead(200,{'content-type':'text/html'});res.end(html);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let context;
 try{
  context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,chromiumSandbox:true,viewport:{width:1000,height:700},args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`]});
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');const page=await context.newPage(),url=`http://127.0.0.1:${server.address().port}`;await page.goto(url);
  const state=await worker.evaluate(async ({url})=>{await chrome.storage.local.set({serviceOrigin:url});const tab=(await chrome.tabs.query({})).find(t=>t.url===url+'/');await capture(tab.id,'main');return (await chrome.storage.session.get(stateKey(tab.id)))[stateKey(tab.id)]},{url});
  assert.equal(state.stage,'저장됨',state.error);
  const structure=JSON.parse(upload.get('structure'));
  assert.deepEqual(structure.elements.map(e=>e.kind).sort(),['code','equation','figure','figure','figure','table']);
  assert.equal(structure.elements.find(e=>e.kind==='equation').tex,'E = mc^2 + \\sum_i x_i');
  assert.ok(structure.anchors.length>=25,`anchors ${structure.anchors.length}`);
  const pdf=await getDocument({data:new Uint8Array(await upload.get('file').arrayBuffer())}).promise;
  const regions=[];let missed=0;
  for(let n=1;n<=pdf.numPages;n++){
   const p=await pdf.getPage(n),viewport=p.getViewport({scale:1.5}),content=await p.getTextContent(),result=await mapWebStructure(structure,p,viewport,content);
   assert.ok(result.calibrated,`page ${n} calibrated`);missed+=result.missed;
   const centers=content.items.filter(i=>i.str.trim()).map(i=>{const [x,y]=viewport.convertToViewportPoint(i.transform[4]+i.width/2,i.transform[5]+i.height/3);return {str:i.str,x,y}});
   for(const r of result.regions){
    regions.push({...r,page:n});
    // 본문 문단의 글자는 어떤 영역에도 들어가지 않는다.
    assert.ok(!centers.some(c=>/paragraph number/.test(c.str)&&c.x>r.x&&c.x<r.right&&c.y>r.y&&c.y<r.bottom),`${r.kind} on page ${n} covers body text`);
    const own={table:/Benchmark results|model-\d/,figure:/^Figure \d/,equation:/mc/,code:/compute\(/}[r.kind];
    assert.ok(centers.some(c=>own.test(c.str)&&c.x>r.x&&c.x<r.right&&c.y>r.y&&c.y<r.bottom),`${r.kind} on page ${n} misses its own text`);
   }
  }
  assert.equal(missed,0);
  const kinds=regions.map(r=>r.kind);
  assert.equal(kinds.filter(k=>k==='figure').length,3);assert.equal(kinds.filter(k=>k==='table').length,1);assert.equal(kinds.filter(k=>k==='equation').length,1);
  // 페이지를 넘는 코드 블록은 페이지마다 보이는 부분이 영역이 된다.
  assert.ok(new Set(regions.filter(r=>r.kind==='code').map(r=>r.page)).size>=2);
  assert.equal(regions.find(r=>r.kind==='equation').caption,'E = mc^2 + \\sum_i x_i');assert.match(regions.find(r=>r.kind==='table').caption,/^Table 1/);
  // 위치를 잘못 옮기면 확인에서 걸러져 영역을 내지 않는다.
  const shifted={...structure,elements:structure.elements.map(e=>({...e,y:e.y+150,media:e.media?.map(m=>({...m,y:m.y+150}))}))};
  let wrong=0;for(let n=1;n<=pdf.numPages;n++){const p=await pdf.getPage(n),viewport=p.getViewport({scale:1});wrong+=(await mapWebStructure(shifted,p,viewport,await p.getTextContent())).regions.length}
  assert.equal(wrong,0);
 }finally{await context?.close();await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})}
});

test('narrowing a wide page to its body text keeps the title banner rows unwrapped',async()=>{
 // crypto.subtle for the content hash needs a secure origin, so the fixture is served from 127.0.0.1.
 const html=`<!doctype html><style>main{max-width:1400px;margin:auto}.links{display:flex;flex-wrap:wrap;gap:12px;justify-content:center}.links a{flex:none;width:180px;border:1px solid}.grid{display:grid;grid-template-columns:200px 1fr}article{max-width:640px}</style><main><section><h1>Title</h1><div class="links">${['Paper','Code','Dataset','Model'].map(x=>`<a href="#">${x}</a>`).join('')}</div></section><div class="grid"><nav>Contents</nav><article>${'<p>This paragraph is long enough to count as body text for the capture width heuristic and repeats.</p>'.repeat(6)}</article></div></main>`;
 const server=createServer((req,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.addScriptTag({path:resolve('extension/Readability.js')});await page.addScriptTag({path:resolve('extension/link-info.js')});await page.addScriptTag({path:resolve('extension/page.js')});
  const info=await page.evaluate(()=>window.__sunlightPrepare({scope:'main'}));
  assert.equal(info.scopeUsed,'main');assert.ok(info.targetWidth<1000,`body width ${info.targetWidth}`);
  await page.setViewportSize({width:Math.ceil(info.targetWidth)+32,height:900});
  const tops=await page.locator('.links a').evaluateAll(links=>links.map(a=>Math.round(a.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size,1,`button rows ${tops}`);
 }finally{await browser.close();await new Promise(r=>server.close(r))}
});
