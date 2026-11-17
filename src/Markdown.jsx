import React from 'react';
import Markdown,{RuleType} from 'markdown-to-jsx/react';
import {BOLD_GAP,linkKeywords,spaceBoldEdges} from './markdownText.js';

// AI 응답(마크다운)을 React 요소로 렌더링한다. 원시 HTML은 해석하지 않고 링크는 새 탭으로 연다.
const Link=props=><a {...props} target="_blank" rel="noopener noreferrer"/>;
// 굵게 표시를 살리려고 넣은 BOLD_GAP은 해석이 끝난 글자에서 지워 화면에 보이지 않게 한다.
const renderRule=(next,node)=>node.type===RuleType.text&&node.text.includes(BOLD_GAP)?node.text.replaceAll(BOLD_GAP,''):next();
const options={disableParsingRawHTML:true,forceBlock:true,overrides:{a:{component:Link}},renderRule};

// keywords([{term, index}])와 onKeyword를 넘기면 항목마다 키워드가 처음 나오는 곳을 버튼으로 바꾸고, 누르면 onKeyword(index)를 부른다.
export default function MarkdownText({text,className='',keywords,onKeyword}){
  const source=onKeyword?linkKeywords(String(text||''),keywords):String(text||'');
  const opts=onKeyword?{...options,overrides:{a:{component:({href,children,...props})=>href?.startsWith('#keyword-')
    ?<button type="button" className="keyword-link" title="논문에서 처음 정의한 곳으로 이동" onClick={()=>onKeyword(Number(href.slice(9)))}>{children}</button>
    :<Link href={href} {...props}>{children}</Link>}}}:options;
  return <div className={'markdown '+className}><Markdown options={opts}>{spaceBoldEdges(source)}</Markdown></div>;
}
