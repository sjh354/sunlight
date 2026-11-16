const $=id=>document.getElementById(id),busy=new Set(['페이지 준비 중','PDF 생성 중','서재에 저장 중']),cancellable=new Set(['페이지 준비 중','PDF 생성 중']);
const DEFAULT_ORIGIN='https://sunlight.sjh354.xyz';
let serviceOrigin=DEFAULT_ORIGIN;
function pattern(origin){const u=new URL(origin);return `${u.protocol}//${u.hostname}/*`}
async function render(){
 const {captureState:s}=await chrome.storage.local.get('captureState');$('status').replaceChildren();
 $('main').disabled=$('full').disabled=busy.has(s?.stage);
 if(!s)return;
 const text=document.createElement('div');text.textContent=s.stage==='실패'?`실패: ${s.error}`:s.stage;$('status').append(text);
 if(s.itemId){const b=document.createElement('button');b.textContent='서재에서 열기';b.onclick=()=>chrome.tabs.create({url:`${s.serviceOrigin}/paper/${s.itemId}`});$('status').append(b)}
 if(cancellable.has(s.stage)){const b=document.createElement('button');b.textContent='취소';b.onclick=()=>{b.disabled=true;chrome.runtime.sendMessage({type:'cancel'})};$('status').append(b)}
 if(s.stage==='로그인 필요'){const b=document.createElement('button');b.textContent='로그인';b.onclick=()=>chrome.tabs.create({url:`${s.serviceOrigin}/api/auth/google`});$('status').append(b)}
 if(s.stage==='실패'){const b=document.createElement('button');b.textContent='다시 시도';b.onclick=()=>start(s.scope||'main');$('status').append(b)}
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
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.captureState)render()});
$('settings').onclick=()=>chrome.runtime.openOptionsPage();
async function start(scope){
 try{
  const permitted=await chrome.permissions.request({origins:[pattern(serviceOrigin)]});
  if(!permitted)throw Error('서비스 주소 접근 권한이 필요합니다.');
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(!tab?.id||!/^https?:\/\//.test(tab.url||''))throw Error('웹 페이지에서 다시 시도해 주세요.');
  await chrome.runtime.sendMessage({type:'capture',tabId:tab.id,scope});
 }catch(error){await chrome.storage.local.set({captureState:{stage:'실패',error:String(error.message||error),scope}})}
}
$('main').onclick=()=>start('main');$('full').onclick=()=>start('full');chrome.tabs.query({active:true,currentWindow:true}).then(([tab])=>{$('pageTitle').textContent=tab?.title||''});chrome.storage.local.get('serviceOrigin').then(value=>{serviceOrigin=value.serviceOrigin||DEFAULT_ORIGIN;account();return render()});
