const DEFAULT_ORIGIN='https://sunlight.sjh354.xyz',field=document.getElementById('origin'),status=document.getElementById('status');
chrome.storage.local.get('serviceOrigin').then(({serviceOrigin})=>field.value=serviceOrigin||DEFAULT_ORIGIN);
document.getElementById('form').onsubmit=async event=>{
 event.preventDefault();try{
  const url=new URL(field.value.trim());
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||(url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw Error('서비스 주소를 확인해 주세요.');
  const allowed=await chrome.permissions.request({origins:[`${url.protocol}//${url.hostname}/*`]});if(!allowed)throw Error('서비스 주소 접근 권한이 필요합니다.');
  await chrome.storage.local.set({serviceOrigin:url.origin});field.value=url.origin;status.textContent='저장됨';
 }catch(error){status.textContent=error.message||'저장하지 못했습니다.'}
};
