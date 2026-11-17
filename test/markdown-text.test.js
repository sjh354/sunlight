import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BOLD_GAP,spaceBoldEdges} from '../src/markdownText.js';

const gap=text=>text.replaceAll('_',BOLD_GAP);

test('bold text ending or starting with punctuation gets an invisible gap only where Korean attaches to it',()=>{
  assert.equal(spaceBoldEdges('**이 논문의 방법(DALL·E 2)**은 CLIP'),gap('**이 논문의 방법(DALL·E 2)**_은 CLIP'));
  assert.equal(spaceBoldEdges('모델**(CLIP)**이다'),gap('모델_**(CLIP)**_이다'));
  assert.equal(spaceBoldEdges('**"인용"**이다, **끝.**'),gap('**"인용"**_이다, **끝.**'));
  // 이미 굵게가 되는 경우와 코드는 그대로 둔다.
  assert.equal(spaceBoldEdges('**방법**은 **2022**년, **(a)** 는'),'**방법**은 **2022**년, **(a)** 는');
  assert.equal(spaceBoldEdges('`x**(a)**b` 와\n```\ny**(b)**c\n```'),'`x**(a)**b` 와\n```\ny**(b)**c\n```');
});
