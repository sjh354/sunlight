import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatSummary,keywordList} from '../server/llm/summary-format.js';

const empty=keys=>Object.fromEntries(keys.map(k=>[k,[]]));
const sections=['background','idea','approach','results','scope','taxonomy','trends','open_problems','motivation','composition','evaluation','question','design','findings','limitations'];

test('a method paper becomes labeled lines and sections in type order, skipping empty sections and other types',()=>{
  const r=formatSummary({paper_type:'method',keywords:[{term:'Transformer',anchor:'a new simple network architecture, the Transformer',section:'3.'}],
    short_summary:{first:'순차 계산 때문에 병렬화가 어려움',second:'self-attention만으로 구성함',third:'28.4 BLEU를 얻음'},
    sections:{...empty(sections),results:['- 28.4 BLEU'],background:['RNN은  병렬화가 어려움'],scope:['서베이 항목은 무시됨']}},'paper');
  assert.equal(r.short_summary,'**문제** 순차 계산 때문에 병렬화가 어려움\n\n**방법** self-attention만으로 구성함\n\n**결과** 28.4 BLEU를 얻음');
  assert.equal(r.summary,'#### 배경과 문제\n- RNN은 병렬화가 어려움\n\n#### 결과\n- 28.4 BLEU');
  assert.deepEqual(r.keywords,[{term:'Transformer',anchor:'a new simple network architecture, the Transformer',section:'3'}]);
});

test('survey papers and web captures use their own labels',()=>{
  const survey=formatSummary({paper_type:'survey',keywords:[],short_summary:{first:'a',second:'b',third:'c'},sections:{...empty(sections),taxonomy:['t'],open_problems:['o']}},'paper');
  assert.equal(survey.short_summary,'**범위** a\n\n**정리 방식** b\n\n**핵심 결론** c');assert.equal(survey.summary,'#### 분류 체계\n- t\n\n#### 열린 문제\n- o');
  const web=formatSummary({keywords:[],short_summary:{first:'a',second:'b',third:'c'},sections:{claims:['주장'],explanations:[],examples:[],cautions:['주의']}},'web');
  assert.equal(web.short_summary,'**주제** a\n\n**핵심 내용** b\n\n**시사점** c');assert.equal(web.summary,'#### 핵심 주장\n- 주장\n\n#### 주의할 점\n- 주의');
});

test('unknown paper types or empty answers are rejected so they are not cached',()=>{
  assert.throws(()=>formatSummary({paper_type:'other',short_summary:{first:'a'},sections:{}},'paper'),/invalid summary/);
  assert.throws(()=>formatSummary({paper_type:'method',short_summary:{first:'a',second:'',third:''},sections:empty(sections)},'paper'),/invalid summary/);
});

test('keywords keep only term objects and drop duplicates',()=>{
  assert.deepEqual(keywordList([{term:'ViT'},{term:'vit',anchor:'x'},{term:' CLIP ',anchor:' we use  CLIP ',section:' 5.2 '},'ViT','',null]),[{term:'ViT',anchor:'',section:''},{term:'CLIP',anchor:'we use CLIP',section:'5.2'}]);
});
