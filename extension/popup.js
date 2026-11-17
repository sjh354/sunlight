const $=id=>document.getElementById(id),busy=new Set(['페이지 준비 중','PDF 생성 중','서재에 저장 중']),cancellable=new Set(['페이지 준비 중','PDF 생성 중']);
const DEFAULT_ORIGIN='https://sunlight.sjh354.xyz';
let serviceOrigin=DEFAULT_ORIGIN,tab=null;
const stateKey=tabId=>`capture:${tabId}`,samePage=(a,b)=>{try{const x=new URL(a),y=new URL(b);x.hash=y.hash='';return x.href===y.href}catch{return false}};
function pattern(origin){const u=new URL(origin);return `${u.protocol}//${u.hostname}/*`}
// 저장 상태는 탭마다 따로 저장된다. 지금 탭의 상태만, 그 탭이 저장할 때와 같은 주소에 있을 때 보여준다. 저장은 한 번에 하나만 하므로 다른 탭이 저장 중이면 버튼을 막는다.
async function render(){
 const states=await chrome.storage.session.get(null),own=tab?.id!==undefined?states[stateKey(tab.id)]:null;
 const s=own&&(busy.has(own.stage)||samePage(own.url,tab.url))?own:null,elsewhere=!busy.has(s?.stage)&&Object.entries(states).some(([key,value])=>key.startsWith('capture:')&&busy.has(value?.stage));
 $('status').replaceChildren();$('main').disabled=$('full').disabled=busy.has(s?.stage)||elsewhere;
 if(elsewhere){$('status').textContent='다른 탭에서 저장 중입니다.';return}
 if(!s)return;
 const text=document.createElement('div');text.textContent=s.stage==='실패'?`실패: ${s.error}`:s.stage;$('status').append(text);
 if(s.itemId){const b=document.createElement('button');b.textContent='서재에서 열기';b.onclick=()=>chrome.tabs.create({url:`${s.serviceOrigin}/paper/${s.itemId}`});$('status').append(b)}
 if(cancellable.has(s.stage)){const b=document.createElement('button');b.textContent='취소';b.onclick=()=>{b.disabled=true;chrome.runtime.sendMessage({type:'cancel'})};$('status').append(b)}
 if(s.stage==='로그인 필요'){const b=document.createElement('button');b.textContent='로그인';b.onclick=()=>chrome.tabs.create({url:`${s.serviceOrigin}/api/auth/google`});$('status').append(b)}
 if(s.stage==='실패'){const b=document.createElement('button');b.textContent='다시 시도';b.onclick=()=>start(s.scope||'main');$('status').append(b)}
 // 같은 주소 항목을 바꾸면 예전 PDF 위치에 묶인 표시가 지워지므로 먼저 묻는다.
 if(s.stage==='확인 필요'){
  const m=s.marks||{},lost=[['하이라이트',m.highlights],['주석',m.annotations],['필기',m.ink],['그림 설명',m.figures]].filter(([,n])=>n>0).map(([name,n])=>`${name} ${n}개`).join(', ');
  text.textContent=`이미 저장한 페이지입니다. 새 캡처로 바꾸면 ${lost}가 지워집니다. 노트·태그·폴더·별점·AI 대화는 그대로 남습니다.`;
  for(const [label,mode] of [['바꾸기','replace'],['따로 저장','new']]){const b=document.createElement('button');b.textContent=label;b.onclick=()=>start(s.scope||'main',mode);$('status').append(b)}
 }
}
// 서비스 세션 쿠키로 계정 연결 여부를 확인한다. 호스트 권한이 없으면 쿠키가 실리지 않으므로 먼저 권한을 받는다.
async function account(){
 const el=$('account'),link=(label,onclick)=>{const b=document.createElement('button');b.className='link';b.textContent=label;b.onclick=onclick;el.append(' · ',b)};
 el.className='account';el.textContent='계정 확인 중…';
 try{
  if(!await chrome.permissions.contains({origins:[pattern(serviceOrigin)]})){el.textContent='계정 확인 전';link('권한 허용',async()=>{if(await chrome.permissions.request({origins:[pattern(serviceOrigin)]}))account()});return}
  const response=await fetch(`${serviceOrigin}/api/auth/session`,{credentials:'include'});if(!response.ok)throw Error();
  const {user}=await response.json();
  if(user){el.classList.add('on');el.textContent='계정 연결됨'+(user.email||user.name?` · ${user.email||user.name}`:'');el.title=new URL(serviceOrigin).host}
  else{el.textContent='계정 연결 안 됨';link('로그인',()=>chrome.tabs.create({url:`${serviceOrigin}/api/auth/google`}))}
 }catch{el.className='account error';el.textContent='서비스에 연결할 수 없음'}
}
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='session'&&Object.keys(changes).some(key=>key.startsWith('capture:')))render()});
$('settings').onclick=()=>chrome.runtime.openOptionsPage();
async function start(scope,mode=''){
 try{
  const permitted=await chrome.permissions.request({origins:[pattern(serviceOrigin)]});
  if(!permitted)throw Error('서비스 주소 접근 권한이 필요합니다.');
  if(!tab?.id||!/^https?:\/\//.test(tab.url||''))throw Error('웹 페이지에서 다시 시도해 주세요.');
  await chrome.runtime.sendMessage({type:'capture',tabId:tab.id,scope,mode});
 }catch(error){const message=String(error.message||error);if(tab?.id!==undefined)await chrome.storage.session.set({[stateKey(tab.id)]:{stage:'실패',error:message,scope,url:tab.url}});else $('status').textContent=`실패: ${message}`}
}
// 링크만 저장: PDF를 만들지 않고 주소·제목·사이트 이름만 링크 모음에 보낸다. 주소는 웹 캡처와 같은 규칙(link-info.js)으로 정한다.
async function saveLink(){
 const el=$('status');$('link').disabled=true;el.textContent='링크 저장 중';
 try{
  if(!await chrome.permissions.request({origins:[pattern(serviceOrigin)]}))throw Error('서비스 주소 접근 권한이 필요합니다.');
  if(!tab?.id||!/^https?:\/\//.test(tab.url||''))throw Error('웹 페이지에서 다시 시도해 주세요.');
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['link-info.js']});
  const [{result:info}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>window.__sunlightLinkInfo()});
  const response=await fetch(`${serviceOrigin}/api/import/link`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:info.url,title:String(info.title||'').slice(0,500),siteName:String(info.siteName||'').slice(0,255)})});
  if(response.status===401){el.textContent='로그인이 필요합니다.';const b=document.createElement('button');b.textContent='로그인';b.onclick=()=>chrome.tabs.create({url:`${serviceOrigin}/api/auth/google`});el.append(b);return}
  let result={};try{result=await response.json()}catch{}
  if(!response.ok)throw Error(result.error||`링크를 저장하지 못했습니다. (${response.status})`);
  el.textContent=result.status==='created'?'링크 모음에 저장했습니다.':'이미 링크 모음에 있는 링크입니다.';
 }catch(error){el.textContent=`실패: ${String(error.message||error)}`}
 finally{$('link').disabled=false}
}
$('main').onclick=()=>start('main');$('full').onclick=()=>start('full');$('link').onclick=saveLink;Promise.all([chrome.tabs.query({active:true,currentWindow:true}),chrome.storage.local.get('serviceOrigin')]).then(([[active],value])=>{tab=active||null;$('pageTitle').textContent=tab?.title||'';$('link').disabled=!/^https?:\/\//.test(tab?.url||'');serviceOrigin=value.serviceOrigin||DEFAULT_ORIGIN;account();return render()});
