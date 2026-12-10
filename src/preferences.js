import {useState} from 'react';

let saved={},pending={},timer=null;
const URL='/api/me/preferences';
function migrateLegacyPanel(){if(saved['reader.panel']==='notes')savePreference('reader.panel','ai')}
export function loadPreferences(values){saved=values&&typeof values==='object'?{...values}:{};migrateLegacyPanel()}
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
