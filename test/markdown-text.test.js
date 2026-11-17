import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BOLD_GAP,linkKeywords,spaceBoldEdges} from '../src/markdownText.js';

const gap=text=>text.replaceAll('_',BOLD_GAP);

test('bold text ending or starting with punctuation gets an invisible gap only where Korean attaches to it',()=>{
  assert.equal(spaceBoldEdges('**이 논문의 방법(DALL·E 2)**은 CLIP'),gap('**이 논문의 방법(DALL·E 2)**_은 CLIP'));
  assert.equal(spaceBoldEdges('모델**(CLIP)**이다'),gap('모델_**(CLIP)**_이다'));
  assert.equal(spaceBoldEdges('**"인용"**이다, **끝.**'),gap('**"인용"**_이다, **끝.**'));
  // 이미 굵게가 되는 경우와 코드는 그대로 둔다.
  assert.equal(spaceBoldEdges('**방법**은 **2022**년, **(a)** 는'),'**방법**은 **2022**년, **(a)** 는');
  assert.equal(spaceBoldEdges('`x**(a)**b` 와\n```\ny**(b)**c\n```'),'`x**(a)**b` 와\n```\ny**(b)**c\n```');
});

test('each summary section links the first use of each keyword and bolds later uses, longest terms first, outside headings and code',()=>{
  const links=[{term:'Transformer',index:0},{term:'Vision Transformer',index:1},{term:'ViT',index:2}];
  const text='**문제** Vision Transformer는 Transformer를 씀\n\n#### 방법\n- Transformers와 Transformer 비교, `ViT` 코드, ViTDet 아님\n\n#### ViT 결과\n- ViT가 이김, **ViT 기반** 모델';
  assert.equal(linkKeywords(text,links),'**문제** [Vision Transformer](#keyword-1)는 [Transformer](#keyword-0)를 씀\n\n#### 방법\n- [Transformers](#keyword-0)와 **Transformer** 비교, `ViT` 코드, ViTDet 아님\n\n#### ViT 결과\n- [ViT](#keyword-2)가 이김, **ViT 기반** 모델');
  assert.equal(linkKeywords(text,[]),text);
});
