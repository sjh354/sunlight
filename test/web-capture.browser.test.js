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
 let posts=0,bodyBytes=0,fail=false;
 const server=createServer(async(req,res)=>{
  if(req.url==='/api/import/web'){for await(const chunk of req)bodyBytes+=chunk.length;posts++;res.writeHead(fail?500:201,{'content-type':'application/json'});return res.end(JSON.stringify(fail?{error:'저장 실패'}:{status:'created',itemId:'12345678-1234-1234-1234-123456789abc'}));}
  res.writeHead(200,{'content-type':'text/html'});res.end(`<!doctype html><title>Fixture</title><style>header{position:fixed} main{max-width:600px}</style><header>Menu</header><main><article><h1>Fixture</h1><input value="original">${'<p>This is a long paragraph for the web capture fixture. It contains enough words to identify the article reliably.</p>'.repeat(16)}</article></main>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let context;
 try{
  context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,chromiumSandbox:true,viewport:{width:1000,height:700},args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`]});
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');const page=await context.newPage(),url=`http://127.0.0.1:${server.address().port}`;await page.goto(url);await page.locator('input').fill('unsaved');
  await worker.evaluate(async ({url})=>{await chrome.storage.local.set({serviceOrigin:url});const tabs=await chrome.tabs.query({});const tab=tabs.find(t=>t.url===url+'/');await capture(tab.id,'main')},{url});
  const result=await worker.evaluate(()=>chrome.storage.local.get('captureState'));assert.equal(result.captureState.stage,'저장됨');assert.equal(posts,1);assert.ok(bodyBytes>1000);
  assert.equal(await page.locator('input').inputValue(),'unsaved');assert.equal(await page.locator('header').evaluate(el=>el.style.display),'');assert.equal(await page.locator('article').evaluate(el=>el.style.maxWidth),'');
  fail=true;await worker.evaluate(async ({url})=>{const tab=(await chrome.tabs.query({})).find(t=>t.url===url+'/');await capture(tab.id,'full')},{url});
  assert.equal((await worker.evaluate(()=>chrome.storage.local.get('captureState'))).captureState.stage,'실패');assert.equal(await page.locator('input').inputValue(),'unsaved');assert.equal(await page.locator('header').evaluate(el=>el.style.display),'');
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
  await worker.evaluate(async ({base,site})=>{await chrome.storage.local.set({serviceOrigin:base});const tab=(await chrome.tabs.query({})).find(t=>t.url===site+'/');await capture(tab.id,'main')},{base,site});
  const {captureState}=await worker.evaluate(()=>chrome.storage.local.get('captureState'));assert.equal(captureState.stage,'저장됨',captureState.error);
  const item=await fetch(`${base}/api/papers/${captureState.itemId}`,{headers:{cookie}});assert.equal(item.status,200);assert.equal((await item.json()).webCapture.url,site+'/');
 }finally{
  if(context)await context.close();if(server)await new Promise(r=>server.close(r));await new Promise(r=>fixture.close(r));await db?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;rmSync(dir,{recursive:true,force:true});
 }
});
