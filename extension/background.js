const DEFAULT_ORIGIN='https://sunlight.sjh354.xyz';
let active=false,cancelCapture=null;
const MARGIN=0.4;// PDF 여백(인치). 리더가 페이지 여백을 알 수 있도록 구조 정보에도 CSS px로 넣는다.
// 구조 정보 JSON은 1MB까지 보낸다. 넘으면 요소 글자를 줄이고, 그래도 넘으면 구조 정보 없이 저장한다.
function structureJson(structure){
 if(!structure)return null;const size=value=>new TextEncoder().encode(value).length;let json=JSON.stringify(structure);
 if(size(json)>1000000){for(const e of structure.elements)if(e.text?.length>500){e.text=e.text.slice(0,500);e.cut=true}json=JSON.stringify(structure)}
 return size(json)<=1000000?json:null;
}
// 저장 상태는 탭마다 따로 둔다. 탭 ID는 브라우저를 다시 열면 바뀌므로 세션 저장소에 두고, 탭을 닫으면 지운다.
const stateKey=tabId=>`capture:${tabId}`;
async function state(where,stage,extra={}){await chrome.storage.session.set({[stateKey(where.tabId)]:{stage,url:where.url,...extra}})}
chrome.tabs.onRemoved.addListener(tabId=>chrome.storage.session.remove(stateKey(tabId)));
// mode: 없음(같은 주소면 바꾸되, 지워질 표시가 있으면 묻기), 'replace'(묻지 않고 바꾸기), 'new'(따로 저장).
async function capture(tabId,scope,mode=''){
 if(active)throw Error('이미 저장 중입니다.');active=true;let attached=false;
 // 팝업은 같은 탭이라도 다른 주소로 이동했으면 이 상태를 보여주지 않는다.
 const where={tabId,url:(await chrome.tabs.get(tabId).catch(()=>null))?.url};
 const debuggee={tabId},controller=new AbortController();
 // 취소는 페이지 준비와 PDF 생성 중에만 받는다. 업로드를 시작하면 페이지는 이미 복원된 상태다.
 const aborted=new Promise((_resolve,reject)=>controller.signal.addEventListener('abort',()=>reject(Error('취소됨')),{once:true}));aborted.catch(()=>{});
 const step=promise=>Promise.race([promise,aborted]);
 cancelCapture=async()=>{controller.abort();if(attached)await chrome.debugger.detach(debuggee).catch(()=>{});await chrome.scripting.executeScript({target:{tabId},func:()=>window.__sunlightRestore?.()}).catch(()=>{})};
 try{
  await state(where,'페이지 준비 중');
  const {serviceOrigin=DEFAULT_ORIGIN}=await chrome.storage.local.get('serviceOrigin');
  await step(chrome.scripting.executeScript({target:{tabId},files:['Readability.js','link-info.js','page.js']}));
  const [{result:info}]=await step(chrome.scripting.executeScript({target:{tabId},func:options=>window.__sunlightPrepare(options),args:[{scope}]}));
  if(!info.hash)throw Error('본문 텍스트를 추출하지 못했습니다.');
  const url=new URL(info.canonical);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('페이지 주소를 확인할 수 없습니다.');
  await chrome.debugger.attach(debuggee,'1.3');attached=true;if(controller.signal.aborted)throw Error('취소됨');
  await state(where,'PDF 생성 중');
  const send=(method,params)=>step(chrome.debugger.sendCommand(debuggee,method,params));
  await send('Emulation.setEmulatedMedia',{media:'screen'});
  const layout=info.scopeUsed==='full'?info.viewportWidth:Math.min(info.viewportWidth,Math.ceil(info.targetWidth)+32);
  const width=layout/96+MARGIN*2;
  // 인쇄와 같은 폭으로 화면을 맞춰 구조 정보를 잰다. 실패해도 PDF는 저장한다.
  let structure=null;
  try{
   await send('Emulation.setDeviceMetricsOverride',{width:layout,height:info.viewportHeight,deviceScaleFactor:0,mobile:false});
   const timeout=new Promise(resolve=>setTimeout(()=>resolve([{result:null}]),10000));
   const [{result}]=await step(Promise.race([chrome.scripting.executeScript({target:{tabId},func:options=>window.__sunlightStructure?.(options),args:[{margin:MARGIN*96}]}),timeout]));
   structure=result||null;
  }catch(error){if(controller.signal.aborted)throw error}
  await send('Emulation.clearDeviceMetricsOverride');
  const {data}=await send('Page.printToPDF',{printBackground:true,displayHeaderFooter:false,preferCSSPageSize:false,paperWidth:width,paperHeight:width*1.414,marginTop:MARGIN,marginBottom:MARGIN,marginLeft:MARGIN,marginRight:MARGIN});
  await chrome.debugger.detach(debuggee);attached=false;
  await chrome.scripting.executeScript({target:{tabId},func:()=>window.__sunlightRestore?.()});
  if(controller.signal.aborted)throw Error('취소됨');cancelCapture=null;
  await state(where,'서재에 저장 중');
  if(Math.floor(data.length*3/4)>100*1024*1024+2)throw Error('PDF 크기는 100MB 이하여야 합니다.');
  const binary=atob(data),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  if(bytes.length>100*1024*1024)throw Error('PDF 크기는 100MB 이하여야 합니다.');
  const body=new FormData();body.append('file',new Blob([bytes],{type:'application/pdf'}),'capture.pdf');body.append('url',url.href);body.append('title',(info.title||url.hostname).slice(0,500));body.append('siteName',(info.siteName||url.hostname).slice(0,255));body.append('contentHash',info.hash);body.append('capturedAt',new Date().toISOString());if(mode)body.append('mode',mode);const json=structureJson(structure);if(json)body.append('structure',json);
  const response=await fetch(`${serviceOrigin}/api/import/web`,{method:'POST',credentials:'include',body});
  if(response.status===401){await state(where,'로그인 필요',{serviceOrigin});return}
  let result={};try{result=await response.json()}catch{}
  // 같은 주소 항목을 바꾸면 하이라이트 등이 지워지는 경우: 팝업에서 바꾸기·따로 저장을 고르게 한다.
  if(response.status===409&&result.status==='confirm'&&/^[0-9a-f-]{36}$/i.test(result.itemId||'')){await state(where,'확인 필요',{itemId:result.itemId,marks:result.marks||{},serviceOrigin,scope});return}
  if(!response.ok)throw Error(result.error||`서재에 저장하지 못했습니다. (${response.status})`);
  if(!/^[0-9a-f-]{36}$/i.test(result.itemId||'')||!['created','updated','unchanged'].includes(result.status))throw Error('서버 응답을 확인할 수 없습니다.');
  await state(where,{created:'저장됨',updated:'업데이트됨',unchanged:'변경 없음'}[result.status],{itemId:result.itemId,serviceOrigin});
 }catch(error){if(controller.signal.aborted)await state(where,'취소됨');else await state(where,'실패',{error:String(error?.message||error),scope});}
 finally{
  if(attached)await chrome.debugger.detach(debuggee).catch(()=>{});
  await chrome.scripting.executeScript({target:{tabId},func:()=>window.__sunlightRestore?.()}).catch(()=>{});
  active=false;cancelCapture=null;
 }
}
chrome.runtime.onMessage.addListener((message,_sender,reply)=>{
 if(message.type==='cancel'){cancelCapture?.();reply({ok:true});return false}
 if(message.type!=='capture')return false;
 if(active){reply({ok:false,error:'이미 저장 중입니다.'});return false}
 capture(message.tabId,message.scope,['replace','new'].includes(message.mode)?message.mode:'').then(()=>reply({ok:true}),error=>reply({ok:false,error:String(error.message||error)}));return true;
});
