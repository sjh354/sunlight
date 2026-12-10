import React from 'react';
import Markdown,{RuleType} from 'markdown-to-jsx/react';
import {BOLD_GAP,linkKeywords,spaceBoldEdges,stripBoldGaps} from './markdownText.js';

const Link=props=><a {...props} target="_blank" rel="noopener noreferrer"/>;
const renderRule=(next,node)=>node.type===RuleType.text&&node.text.includes(BOLD_GAP)?stripBoldGaps(node.text):next();
const options={disableParsingRawHTML:true,forceBlock:true,overrides:{a:{component:Link}},renderRule};

export default function MarkdownText({text,className='',keywords,onKeyword}){
  const source=onKeyword?linkKeywords(String(text||''),keywords):String(text||'');
  const opts=onKeyword?{...options,overrides:{a:{component:({href,children,...props})=>href?.startsWith('#keyword-')
    ?<button type="button" className="keyword-link" title="논문에서 처음 정의한 곳으로 이동" onClick={()=>onKeyword(Number(href.slice(9)))}>{children}</button>
    :<Link href={href} {...props}>{children}</Link>}}}:options;
  return <div className={'markdown '+className}><Markdown options={opts}>{spaceBoldEdges(source)}</Markdown></div>;
}
