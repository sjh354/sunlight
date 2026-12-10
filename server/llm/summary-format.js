import {presetFingerprint} from './client.js';

const PAPER={
  method:{lines:['문제','방법','결과'],sections:[['background','배경과 문제'],['idea','핵심 아이디어'],['approach','방법'],['results','결과'],['limitations','한계']]},
  survey:{lines:['범위','정리 방식','핵심 결론'],sections:[['scope','다루는 범위'],['taxonomy','분류 체계'],['trends','주요 흐름과 비교'],['open_problems','열린 문제']]},
  benchmark:{lines:['목적','구성','발견'],sections:[['motivation','만든 이유'],['composition','구성'],['evaluation','주요 평가 결과'],['limitations','한계']]},
  analysis:{lines:['질문','설계','발견'],sections:[['question','연구 질문'],['design','실험 설계'],['findings','발견'],['limitations','한계']]},
};
const WEB={lines:['주제','핵심 내용','시사점'],sections:[['claims','핵심 주장'],['explanations','주요 설명'],['examples','예시'],['cautions','주의할 점']]};
const clean=value=>typeof value==='string'?value.replace(/\s+/g,' ').trim().replace(/^[-*•]\s+/,''):'';

export function keywordList(value){
  const seen=new Set(),out=[];
  for(const item of Array.isArray(value)?value:[]){
    const term=clean(typeof item==='string'?item:item?.term).slice(0,100),anchor=typeof item==='string'?'':clean(item?.anchor).slice(0,300);
    const section=typeof item==='string'?'':clean(item?.section).replace(/\.$/,'').slice(0,20);
    if(!term||seen.has(term.toLowerCase()))continue;
    seen.add(term.toLowerCase());out.push({term,anchor,section});
  }
  return out.slice(0,20);
}

export function formatSummary(parsed,origin){
  const layout=origin==='web'?WEB:PAPER[parsed?.paper_type];
  if(!layout)throw new Error('invalid summary response');
  const lines=['first','second','third'].map((key,i)=>[layout.lines[i],clean(parsed.short_summary?.[key])]).filter(([,text])=>text);
  const sections=layout.sections.map(([key,label])=>[label,(Array.isArray(parsed.sections?.[key])?parsed.sections[key]:[]).map(clean).filter(Boolean)]).filter(([,items])=>items.length);
  if(!lines.length||!sections.length)throw new Error('invalid summary response');
  return {
    short_summary:lines.map(([label,text])=>`**${label}** ${text}`).join('\n\n').slice(0,10000),
    summary:sections.map(([label,items])=>`#### ${label}\n${items.map(x=>`- ${x}`).join('\n')}`).join('\n\n').slice(0,30000),
    keywords:keywordList(parsed.keywords),
  };
}

export const SUMMARY_AI_MODE='openai:v6',SUMMARY_DEMO_MODE='demo:v2';
export const summaryEnabled=()=>process.env.SUNLIGHT_AI!=='false'&&Boolean(process.env.OPENAI_API_KEY);
const summaryModel=()=>process.env.OPENAI_MODEL||'gpt-6-luna';
export const summaryMode=({preset,sourceHash,macrosExpanded})=>`${SUMMARY_AI_MODE}:${presetFingerprint(preset)}:${sourceHash}${macrosExpanded?':m1':''}:${summaryModel()}`;
export function summaryModePattern(preset){
  if(!summaryEnabled())return SUMMARY_DEMO_MODE;
  const like=text=>text.replace(/[\\%_]/g,'\\$&');
  return `${like(SUMMARY_AI_MODE)}:${presetFingerprint(preset)}:%:${like(summaryModel())}`;
}
