import {test} from 'node:test';
import assert from 'node:assert/strict';
import {locateKeywords} from '../src/keywordLocation.js';

const CHAR_WIDTH=5,FONT_SIZE=10;
const fakePdf=pages=>({numPages:pages.length,getPage:async n=>({
  getViewport:()=>({convertToViewportPoint:(x,y)=>[x,800-y]}),
  getTextContent:async()=>({items:pages[n-1].map((str,i)=>({str,width:str.length*CHAR_WIDTH,transform:[FONT_SIZE,0,0,FONT_SIZE,50,700-i*20],hasEOL:true}))})})});

const pdf=fakePdf([
  ['Abstract','We present ViT, a Vision Transformer for images.'],
  ['1 Introduction','Recent activity in vision uses ViT backbones.','In this work we introduce the Vision Trans-','former (ViT), which applies attention to patches.'],
]);

test('keywords go to the sentence that defines them, across a hyphenated line break',async()=>{
  const [vit,vision]=await locateKeywords(pdf,[{term:'ViT',anchor:'we introduce the Vision Transformer (ViT), which applies'},{term:'Vision Transformer',anchor:'In this work we introduce the Vision Transformer'}]);
  assert.equal(vit.page,2);assert.equal(vit.y,800-640-FONT_SIZE);
  assert.deepEqual([vision.page,vision.y],[2,800-660-FONT_SIZE]);assert.equal(vision.x,50+CHAR_WIDTH*'In this work we introduce the '.length);
  assert.deepEqual(vision.lines.map(r=>r.y),[800-660-FONT_SIZE,800-640-FONT_SIZE]);
});

test('without a usable anchor the first use after the introduction wins, and short terms do not match inside words',async()=>{
  const [vit,missing,none]=await locateKeywords(pdf,[{term:'ViT',anchor:''},{term:'attention',anchor:'a sentence that is not in the paper at all'},{term:'BERT',anchor:''}]);
  assert.deepEqual([vit.page,vit.y,vit.x],[2,800-680-FONT_SIZE,50+CHAR_WIDTH*'Recent activity in vision uses '.length]);
  assert.deepEqual([missing.page,missing.y],[2,800-640-FONT_SIZE]);
  assert.equal(none,null);
});

test('table of contents lines are skipped for both the introduction heading and the term',async()=>{
  const toc=fakePdf([
    ['Contents','1 Introduction . . . . . . . . 1','5.2 Where and how to add in-fusion capacity . . . . . . 12'],
    ['1 Introduction','Encoders come first.','We then add in-fusion capacity inside the backbone.'],
  ]);
  const [infusion]=await locateKeywords(toc,[{term:'in-fusion',anchor:''}]);
  assert.deepEqual([infusion.page,infusion.y,infusion.x],[2,800-660-FONT_SIZE,50+CHAR_WIDTH*'We then add '.length]);
});

test('when the anchor is not found, the section number leads to the body heading, not the contents or a sentence citing it',async()=>{
  const paper=fakePdf([
    ['Contents','5.2 Where and how to add capacity . . . . . . 12','1 Introduction','We compare in-fusion capacity with encoders, see Section 5.2 and 5.2 points.'],
    ['5.2','Where and how to add capacity','We place in-fusion capacity inside the backbone.'],
  ]);
  const [found,unnumbered]=await locateKeywords(paper,[{term:'in-fusion',anchor:'a quote the model paraphrased badly',section:'5.2'},{term:'in-fusion',anchor:'',section:''}]);
  assert.deepEqual([found.page,found.y,found.x],[2,800-660-FONT_SIZE,50+CHAR_WIDTH*'We place '.length]);
  assert.deepEqual([unnumbered.page,unnumbered.y],[1,800-640-FONT_SIZE]);
});

test('a term split by a font change stays one box on its line, and a term wrapped to the next line gets a box per line',async()=>{
  const piece=(str,x,y,eol=false)=>({str,width:str.length*CHAR_WIDTH,transform:[FONT_SIZE,0,0,FONT_SIZE,x,y],hasEOL:eol});
  const items=[piece('evidence of ',50,700),piece('actualized',110,700),piece(' disempowerment.',160,700,true),piece('We call this Authority',50,680,true),piece('projection roles.',50,660,true)];
  const doc={numPages:1,getPage:async()=>({getViewport:()=>({convertToViewportPoint:(x,y)=>[x,800-y]}),getTextContent:async()=>({items})})};
  const [split,wrapped]=await locateKeywords(doc,[{term:'actualized disempowerment',anchor:''},{term:'authority projection',anchor:''}]);
  assert.deepEqual(split.lines,[{x:110,y:90,w:CHAR_WIDTH*'actualized disempowerment'.length,h:12}]);
  assert.deepEqual(wrapped.lines,[{x:50+CHAR_WIDTH*'We call this '.length,y:110,w:CHAR_WIDTH*'Authority'.length,h:12},{x:50,y:130,w:CHAR_WIDTH*'projection'.length,h:12}]);
  assert.deepEqual([wrapped.x,wrapped.y],[wrapped.lines[0].x,wrapped.lines[0].y]);
});
