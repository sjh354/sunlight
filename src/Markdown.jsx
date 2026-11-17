import React from 'react';
import Markdown,{RuleType} from 'markdown-to-jsx/react';
import {BOLD_GAP,spaceBoldEdges} from './markdownText.js';

// AI 응답(마크다운)을 React 요소로 렌더링한다. 원시 HTML은 해석하지 않고 링크는 새 탭으로 연다.
const Link=props=><a {...props} target="_blank" rel="noopener noreferrer"/>;
// 굵게 표시를 살리려고 넣은 BOLD_GAP은 해석이 끝난 글자에서 지워 화면에 보이지 않게 한다.
const renderRule=(next,node)=>node.type===RuleType.text&&node.text.includes(BOLD_GAP)?node.text.replaceAll(BOLD_GAP,''):next();
const options={disableParsingRawHTML:true,forceBlock:true,overrides:{a:{component:Link}},renderRule};

export default function MarkdownText({text,className=''}){
  return <div className={'markdown '+className}><Markdown options={options}>{spaceBoldEdges(String(text||''))}</Markdown></div>;
}
