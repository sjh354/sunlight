import {presetFingerprint} from './client.js';

// 요약 응답(paper-summary·web-summary 프리셋의 구조화 응답)을 화면에 보일 마크다운 문자열로 조립한다(planning/summary-format.md).
// 논문은 유형(paper_type)마다 3줄 요약의 이름표와 요약 항목이 다르다. 웹 캡처는 한 가지 구성이다.
const PAPER={
  method:{lines:['문제','방법','결과'],sections:[['background','배경과 문제'],['idea','핵심 아이디어'],['approach','방법'],['results','결과'],['limitations','한계']]},
  survey:{lines:['범위','정리 방식','핵심 결론'],sections:[['scope','다루는 범위'],['taxonomy','분류 체계'],['trends','주요 흐름과 비교'],['open_problems','열린 문제']]},
  benchmark:{lines:['목적','구성','발견'],sections:[['motivation','만든 이유'],['composition','구성'],['evaluation','주요 평가 결과'],['limitations','한계']]},
  analysis:{lines:['질문','설계','발견'],sections:[['question','연구 질문'],['design','실험 설계'],['findings','발견'],['limitations','한계']]},
};
const WEB={lines:['주제','핵심 내용','시사점'],sections:[['claims','핵심 주장'],['explanations','주요 설명'],['examples','예시'],['cautions','주의할 점']]};
// 모델이 글머리표 기호를 붙여 보내도 한 번만 붙도록 지운다.
const clean=value=>typeof value==='string'?value.replace(/\s+/g,' ').trim().replace(/^[-*•]\s+/,''):'';

// 키워드는 {term, anchor, section}으로 저장한다. anchor는 본문에서 그 용어를 처음 정의하는 문장의 일부(원문 그대로), section은 그 문장이 있는 절 번호(예: 5.2)이고,
// 리더가 그 위치로 이동할 때 쓴다. 예전 형식(문자열 배열, section 없는 객체)도 받는다.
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
    // 줄마다 문단으로 나눠야 마크다운에서 한 줄씩 보인다.
    short_summary:lines.map(([label,text])=>`**${label}** ${text}`).join('\n\n').slice(0,10000),
    summary:sections.map(([label,items])=>`#### ${label}\n${items.map(x=>`- ${x}`).join('\n')}`).join('\n\n').slice(0,30000),
    keywords:keywordList(parsed.keywords),
  };
}

// 요약 저장 칸의 mode: 실제 AI는 `openai:v6:<프리셋 지문>:<원문 해시><매크로 표시>:<모델>`, AI가 꺼져 있으면 데모 mode다.
export const SUMMARY_AI_MODE='openai:v6',SUMMARY_DEMO_MODE='demo:v2';
export const summaryEnabled=()=>process.env.SUNLIGHT_AI!=='false'&&Boolean(process.env.OPENAI_API_KEY);
// 지금 프리셋·모델로 만든 요약만 고르는 SQL LIKE 패턴(ESCAPE '\\'). 라이브러리 목록의 3줄 요약 열이 리더가 보여 줄 요약과 같게 하기 위해서다.
export function summaryModePattern(preset){
  if(!summaryEnabled())return SUMMARY_DEMO_MODE;
  const like=text=>text.replace(/[\\%_]/g,'\\$&');
  return `${like(SUMMARY_AI_MODE)}:${presetFingerprint(preset)}:%:${like(process.env.OPENAI_MODEL||'gpt-6-luna')}`;
}
