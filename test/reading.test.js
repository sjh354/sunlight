import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReadingLayout,splitReadingText,readingPlan} from '../server/reading.js';

const line=(text,y,x=10,w=80)=>`<line xMin="${x}" yMin="${y}" xMax="${x+w}" yMax="${y+3}"><word>${text}</word></line>`;
const block=(text,y,x=10,w=80)=>`<block>${line(text,y,x,w)}</block>`;
const page=body=>`<page width="100" height="100">${body}</page>`;
test('abstract, split-number headings, nested sections and references have exact ranges',()=>{
 const xml=page(block('Abstract',10)+block('This abstract describes our model and reports reliable experimental results.',15)+block('1',25,10,2)+block('Introduction',25,14,30)+block('The first paragraph explains the research problem and its motivation.',30)+block('1.1 Details',40)+block('The second paragraph describes the details of our proposed method.',45)+block('2 Results',60)+block('Our results demonstrate improved performance across all the selected tasks.',65)+block('References',75)+block('This reference must never enter any section translation or explanation.',80));
 const s=parseReadingLayout(xml);assert.deepEqual(s.sections.map(x=>[x.title,x.start,x.end]),[['Abstract',0,1],['1 Introduction',1,3],['1.1 Details',2,3],['2 Results',3,4]]);
 assert.equal(s.paragraphs.length,4);assert.equal(s.paragraphs[1].rects[0].page,1);
 assert.deepEqual(readingPlan(s,'s1','translate').paragraphs.map(x=>x.paragraph),['p1','p2']);
 assert.equal(readingPlan(s,'p99','translate'),null);assert.equal(readingPlan(s,'p0','attack'),null);
});
test('cross-page paragraphs stay together and headers and captions stay out',()=>{
 const xml=page(block('Introduction',10)+block('This long paragraph begins here and continues into the next',80))+page(block('page where the argument is finally completed with supporting evidence.',10)+block('Figure 1: These words describe a diagram and are not body text.',30)+block('References',80));
 const s=parseReadingLayout(xml);assert.equal(s.paragraphs.length,1);assert.match(s.paragraphs[0].text,/next page where/);assert.deepEqual(s.paragraphs[0].rects.map(r=>r.page),[1,2]);
});
test('long input is split without loss and section explanation reduces every leaf',()=>{
 const text=Array.from({length:200},(_,i)=>`Sentence ${i} carries evidence and must remain in the final translation.`).join(' '),chunks=splitReadingText(text);
 assert.equal(chunks.join(' '),text);assert.ok(chunks.every(x=>x.length<=3500));
 const s={paragraphs:Array.from({length:30},(_,i)=>({id:`p${i}`,text})),sections:[{id:'s0',start:0,end:30,title:'Introduction'}]};
 const p=readingPlan(s,'s0','explain'),seen=new Set();for(const task of p.tasks){assert.ok(task.deps.every(x=>seen.has(x)));seen.add(task.id)}assert.equal(p.final,p.tasks.at(-1).id);assert.equal(p.paragraphs.length,30);
});
test('empty or unstructured input does not invent sections',()=>{assert.equal(parseReadingLayout(page(block('Arbitrary title',10))).sections.length,0)});

test('two-column order and a smaller-font abstract preserve every sentence',()=>{
 const small=(text,y,x=10)=>`<block><line xMin="${x}" yMin="${y}" xMax="${x+35}" yMax="${y+2.6}"><word>${text}</word></line></block>`;
 const left=block('Abstract',15,10,30)+small('We introduce a new language representation model with clear supporting evidence.',20)+small('A second abstract paragraph reports the outcome of the proposed method.',30)+block('1 Introduction',40,10,30)+block('The introduction begins on the left and continues with more',45,10,35);
 const right=block('evidence from the right column where the sentence is finally complete.',15,55,35)+block('A second paragraph in this column presents the important research findings.',35,55,35)+block('Another paragraph contains additional observations about the experimental results.',50,55,35)+block('2 Results',65,55,35)+block('The measured results demonstrate improved accuracy on all evaluated tasks.',70,55,35);
 const s=parseReadingLayout(page(right+left));assert.equal(s.sections[0].title,'Abstract');assert.equal(s.sections[0].end,2);assert.match(s.paragraphs[0].text,/^We introduce/);const intro=s.sections.find(x=>/Introduction/.test(x.title));assert.match(s.paragraphs[intro.start].text,/more evidence from the right/);
});
test('LaTeX headings are hints only when their text is present in the PDF',()=>{
 const xml=page(block('Our Approach',20)+block('Our approach describes the details of the method and its evaluation.',30));
 assert.equal(parseReadingLayout(xml).sections.length,0);assert.equal(parseReadingLayout(xml,'\\section{Our Approach}').sections[0].title,'Our Approach');assert.equal(parseReadingLayout(xml,'\\section{Other Title}').sections.length,0);
});

test('inline Abstract label becomes a section without losing its first sentence',()=>{
 const inline='<block><line xMin="10" yMin="15" xMax="90" yMax="18"><word xMin="10" yMin="15" xMax="22" yMax="18">Abstract:</word><word xMin="23" yMin="15" xMax="90" yMax="18">This abstract introduces the method and reports the experimental outcome.</word></line>'+line('The next line completes the abstract with its supporting observations.',19)+'</block>';
 const s=parseReadingLayout(page(inline+block('1 Introduction',30)+block('The introduction begins here and explains the research problem in detail.',35)));
 assert.deepEqual(s.sections.map(x=>[x.title,x.start,x.end]),[['Abstract',0,1],['1 Introduction',1,2]]);assert.match(s.paragraphs[0].text,/^This abstract/);assert.match(s.paragraphs[0].text,/supporting observations\.$/);assert.ok(s.sections[0].rects[0].w<.2);
});
