import OpenAI from 'openai';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const names=['web-summary','paper-summary','layout-translation','translate','explain','ask','summary','image-explanation','folder-suggestion'];
const presets=Object.fromEntries(names.map(name=>[name,JSON.parse(readFileSync(new URL(`./presets/${name}.json`,import.meta.url),'utf8'))]));
export function presetFingerprint(name){
  if(!presets[name])throw new Error('Unknown LLM preset');
  return createHash('sha256').update(JSON.stringify(presets[name])).digest('hex').slice(0,16);
}
// 잘린 문자열의 짝 없는 서로게이트는 API가 잘못된 JSON으로 거부하므로 U+FFFD로 바꾼다.
const wellFormed=value=>typeof value==='string'?value.toWellFormed():Array.isArray(value)?value.map(wellFormed):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,wellFormed(item)])):value;
// 실패 원인 진단용 로그 문자열. 오류 메시지에 섞일 수 있는 API 키는 가린다.
export const describeError=error=>[error?.name,error?.status??error?.code,String(error?.message??error).replace(/sk-[\w*.-]+/g,'sk-***').slice(0,300)].filter(x=>x!==undefined&&x!=='').join(' ');
// apiKey가 있으면 그 키(사용자 키)로 부르고, onUsage에는 응답이 미완성이어도 쓴 토큰 사용량을 넘긴다. onSettled는 성공·실패와 상관없이 끝나면 부른다.
// format은 사용자마다 달라지는 응답 형식(예: 폴더 목록이 든 enum)을 넘길 때 쓰고, 없으면 프리셋의 형식을 쓴다.
export async function callLlm({preset,input,maxOutputTokens,apiKey,onUsage,onSettled,format}){
  try{
  const config=presets[preset]&&(format?{...presets[preset],response_format:format}:presets[preset]);if(!config)throw new Error('Unknown LLM preset');
  if(Array.isArray(input)&&input.some(message=>Array.isArray(message.content)&&message.content.some(part=>part.type==='input_file'||(part.type==='input_image'&&preset!=='image-explanation'))))throw new Error('Image or file input is not allowed for this preset');
  const client=new OpenAI({apiKey:apiKey||process.env.OPENAI_API_KEY,maxRetries:0,timeout:60000});
  const response=await client.responses.create({model:process.env.OPENAI_MODEL||'gpt-6-luna',store:false,max_output_tokens:maxOutputTokens,reasoning:{effort:'none'},instructions:config.system_prompt,input:wellFormed(input),...(config.response_format?{text:{format:config.response_format}}:{})});
  await onUsage?.(response.usage);
  return readLlmResponse(response,Boolean(config.response_format));
  }finally{onSettled?.()}
}

export function readLlmResponse(response,json=false){
  if(response.status!=='completed')throw new Error(`LLM response incomplete: ${response.incomplete_details?.reason||response.status}`);
  if(response.output?.some(item=>item.type==='message'&&item.content?.some(part=>part.type==='refusal')))throw new Error('LLM response refused');
  // output_text는 중간 설명(commentary)까지 모든 message를 이어 붙이므로 최종 답 message 하나만 읽는다.
  const messages=(response.output||[]).filter(item=>item.type==='message');
  const final=messages.findLast(item=>item.phase==='final_answer')||messages.at(-1);
  const result=final?.content?.filter(part=>part.type==='output_text').map(part=>part.text).join('').trim();
  // 실패 진단용 응답 구조(항목 종류:phase:글자 수). 본문 내용은 남기지 않는다.
  const shape=()=>`output=[${(response.output||[]).map(item=>[item.type,item.phase,...(item.type==='message'?[item.content?.map(part=>part.type==='output_text'?part.text.length:part.type).join('+')]:[])].filter(Boolean).join(':')).join(', ')}]`;
  if(!result)throw new Error(`LLM response empty; ${shape()}`);
  if(!json)return result;
  try{return JSON.parse(result)}catch(error){throw new Error(`LLM response not JSON: ${error.message}; ${shape()}`)}
}

export async function submitFolderBackground({input,format,maxOutputTokens}){
  return new OpenAI({apiKey:process.env.OPENAI_API_KEY,maxRetries:0,timeout:60000}).responses.create({
    model:process.env.OPENAI_MODEL||'gpt-6-luna',store:false,background:true,background_options:{completion_window:'8h'},service_tier:'default',
    max_output_tokens:maxOutputTokens,reasoning:{effort:'none'},instructions:presets['folder-suggestion'].system_prompt,input:wellFormed(input),text:{format}
  });
}

export async function retrieveFolderBackground(id){
  return new OpenAI({apiKey:process.env.OPENAI_API_KEY,maxRetries:0,timeout:60000}).responses.retrieve(id);
}
