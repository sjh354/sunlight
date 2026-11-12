const DEFAULT_ORIGIN='https://sunlight.sjh354.xyz';
let active=false;
async function state(stage,extra={}){await chrome.storage.local.set({captureState:{stage,...extra}})}
async function capture(tabId,scope){
 if(active)throw Error('이미 저장 중입니다.');active=true;let attached=false;
 const debuggee={tabId};
 try{
  await state('페이지 준비 중');
  const {serviceOrigin=DEFAULT_ORIGIN}=await chrome.storage.local.get('serviceOrigin');
  await chrome.scripting.executeScript({target:{tabId},files:['Readability.js','page.js']});
  const [{result:info}]=await chrome.scripting.executeScript({target:{tabId},func:options=>window.__sunlightPrepare(options),args:[{scope}]});
  if(!info.hash)throw Error('본문 텍스트를 추출하지 못했습니다.');
  const url=new URL(info.canonical);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('페이지 주소를 확인할 수 없습니다.');
  await chrome.debugger.attach(debuggee,'1.3');attached=true;
  await state('PDF 생성 중');
  const send=(method,params)=>chrome.debugger.sendCommand(debuggee,method,params);
  await send('Emulation.setEmulatedMedia',{media:'screen'});
  const layout=info.scopeUsed==='full'?info.viewportWidth:Math.min(info.viewportWidth,Math.ceil(info.targetWidth)+32);
  const width=layout/96+0.8;
  const {data}=await send('Page.printToPDF',{printBackground:true,displayHeaderFooter:false,preferCSSPageSize:false,paperWidth:width,paperHeight:width*1.414,marginTop:0.4,marginBottom:0.4,marginLeft:0.4,marginRight:0.4});
  await chrome.debugger.detach(debuggee);attached=false;
  await chrome.scripting.executeScript({target:{tabId},func:()=>window.__sunlightRestore?.()});
  await state('서재에 저장 중');
  if(Math.floor(data.length*3/4)>100*1024*1024+2)throw Error('PDF 크기는 100MB 이하여야 합니다.');
  const binary=atob(data),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  if(bytes.length>100*1024*1024)throw Error('PDF 크기는 100MB 이하여야 합니다.');
  const body=new FormData();body.append('file',new Blob([bytes],{type:'application/pdf'}),'capture.pdf');body.append('url',url.href);body.append('title',(info.title||url.hostname).slice(0,500));body.append('siteName',(info.siteName||url.hostname).slice(0,255));body.append('contentHash',info.hash);body.append('capturedAt',new Date().toISOString());
  const response=await fetch(`${serviceOrigin}/api/import/web`,{method:'POST',credentials:'include',body});
  if(response.status===401){await state('로그인 필요',{serviceOrigin});return}
  let result={};try{result=await response.json()}catch{}
  if(!response.ok)throw Error(result.error||`서재에 저장하지 못했습니다. (${response.status})`);
  if(!/^[0-9a-f-]{36}$/i.test(result.itemId||'')||!['created','unchanged'].includes(result.status))throw Error('서버 응답을 확인할 수 없습니다.');
  await state(result.status==='created'?'저장됨':'변경 없음',{itemId:result.itemId,serviceOrigin});
 }catch(error){await state('실패',{error:String(error?.message||error),scope});}
 finally{
  if(attached)await chrome.debugger.detach(debuggee).catch(()=>{});
  await chrome.scripting.executeScript({target:{tabId},func:()=>window.__sunlightRestore?.()}).catch(()=>{});
  active=false;
 }
}
chrome.runtime.onMessage.addListener((message,_sender,reply)=>{
 if(message.type!=='capture')return false;
 if(active){reply({ok:false,error:'이미 저장 중입니다.'});return false}
 capture(message.tabId,message.scope).then(()=>reply({ok:true}),error=>reply({ok:false,error:String(error.message||error)}));return true;
});
