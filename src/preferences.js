import {useState} from 'react';

// 마지막 화면 선택을 계정에 저장한다(planning/user-page.md의 마지막 선택 기억).
// 로그인 직후 한 번 불러와 두고, 바뀐 값은 1초 뒤 한 번에 저장한다. 저장에 실패해도 화면 동작은 막지 않는다.
let saved={},pending={},timer=null;
const URL='/api/me/preferences';
export function loadPreferences(values){saved=values&&typeof values==='object'?{...values}:{}}
export const getPreference=(key,fallback)=>key in saved?saved[key]:fallback;
function send(keepalive=false){
  const body=pending;pending={};clearTimeout(timer);timer=null;
  if(Object.keys(body).length)fetch(URL,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive}).catch(()=>{});
}
export function savePreference(key,value){
  if(saved[key]===value)return;
  saved[key]=value;pending[key]=value;clearTimeout(timer);timer=setTimeout(send,1000);
}
if(typeof window!=='undefined')window.addEventListener('pagehide',()=>send(true));
export function usePreference(key,fallback){
  const [value,setValue]=useState(()=>getPreference(key,fallback));
  const set=next=>setValue(previous=>{const value=typeof next==='function'?next(previous):next;savePreference(key,value);return value});
  return [value,set];
}
export async function resetPreferences(){
  saved={};pending={};clearTimeout(timer);timer=null;
  const response=await fetch(URL,{method:'DELETE'});if(!response.ok)throw new Error('화면 설정을 지우지 못했습니다.');
}
