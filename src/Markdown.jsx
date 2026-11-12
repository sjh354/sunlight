import React from 'react';
import Markdown from 'markdown-to-jsx/react';

// AI 응답(마크다운)을 React 요소로 렌더링한다. 원시 HTML은 해석하지 않고 링크는 새 탭으로 연다.
const Link=props=><a {...props} target="_blank" rel="noopener noreferrer"/>;
const options={disableParsingRawHTML:true,forceBlock:true,overrides:{a:{component:Link}}};

export default function MarkdownText({text,className=''}){
  return <div className={'markdown '+className}><Markdown options={options}>{String(text||'')}</Markdown></div>;
}
