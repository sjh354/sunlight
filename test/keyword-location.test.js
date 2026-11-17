import {test} from 'node:test';
import assert from 'node:assert/strict';
import {locateKeywords} from '../src/keywordLocation.js';

// pdf.js와 같은 모양의 가짜 문서. 줄마다 글 조각 하나, 글자 폭 5, 높이 10.
const fakePdf=pages=>({numPages:pages.length,getPage:async n=>({
  getViewport:()=>({convertToViewportPoint:(x,y)=>[x,800-y]}),
  getTextContent:async()=>({items:pages[n-1].map((str,i)=>({str,width:str.length*5,transform:[10,0,0,10,50,700-i*20],hasEOL:true}))})})});

const pdf=fakePdf([
  ['Abstract','We present ViT, a Vision Transformer for images.'],
  ['1 Introduction','Recent activity in vision uses ViT backbones.','In this work we introduce the Vision Trans-','former (ViT), which applies attention to patches.'],
]);

test('keywords go to the sentence that defines them, across a hyphenated line break',async()=>{
  const [vit,vision]=await locateKeywords(pdf,[{term:'ViT',anchor:'we introduce the Vision Transformer (ViT), which applies'},{term:'Vision Transformer',anchor:'In this work we introduce the Vision Transformer'}]);
  assert.equal(vit.page,2);assert.equal(vit.y,800-640-10);
  assert.deepEqual([vision.page,vision.y],[2,800-660-10]);assert.equal(vision.x,50+5*'In this work we introduce the '.length);
});

test('without a usable anchor the first use after the introduction wins, and short terms do not match inside words',async()=>{
  const [vit,missing,none]=await locateKeywords(pdf,[{term:'ViT',anchor:''},{term:'attention',anchor:'a sentence that is not in the paper at all'},{term:'BERT',anchor:''}]);
  // 'activity'의 'vit'는 건너뛰고 서론의 'ViT backbones'로 간다.
  assert.deepEqual([vit.page,vit.y,vit.x],[2,800-680-10,50+5*'Recent activity in vision uses '.length]);
  assert.deepEqual([missing.page,missing.y],[2,800-640-10]);
  assert.equal(none,null);
});

test('table of contents lines are skipped for both the introduction heading and the term',async()=>{
  const toc=fakePdf([
    ['Contents','1 Introduction . . . . . . . . 1','5.2 Where and how to add in-fusion capacity . . . . . . 12'],
    ['1 Introduction','Encoders come first.','We then add in-fusion capacity inside the backbone.'],
  ]);
  const [infusion]=await locateKeywords(toc,[{term:'in-fusion',anchor:''}]);
  assert.deepEqual([infusion.page,infusion.y,infusion.x],[2,800-660-10,50+5*'We then add '.length]);
});

test('when the anchor is not found, the section number leads to the body heading, not the contents or a sentence citing it',async()=>{
  const paper=fakePdf([
    ['Contents','5.2 Where and how to add capacity . . . . . . 12','1 Introduction','We compare in-fusion capacity with encoders, see Section 5.2 and 5.2 points.'],
    ['5.2','Where and how to add capacity','We place in-fusion capacity inside the backbone.'],
  ]);
  const [found,unnumbered]=await locateKeywords(paper,[{term:'in-fusion',anchor:'a quote the model paraphrased badly',section:'5.2'},{term:'in-fusion',anchor:'',section:''}]);
  assert.deepEqual([found.page,found.y,found.x],[2,800-660-10,50+5*'We place '.length]);
  // 절 번호가 없으면 예전처럼 서론 뒤 처음 나오는 곳으로 간다.
  assert.deepEqual([unnumbered.page,unnumbered.y],[1,800-640-10]);
});
