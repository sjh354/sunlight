import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OPS} from 'pdfjs-dist';
import {detectFigures} from '../src/pdfFigures.js';
import {figureSourceContext} from '../server/context.js';

test('figure regions use PDF drawing geometry and caption location',async()=>{
  const page={getOperatorList:async()=>({fnArray:[OPS.save,OPS.transform,OPS.paintImageXObject,OPS.restore],argsArray:[[],[200,0,0,100,50,450],['image'],[]]})};
  const viewport={transform:[1,0,0,-1,0,800],scale:1,width:600,height:800};
  const content={items:[{str:'Figure 1: Experimental results',transform:[12,0,0,12,50,420],width:180}]};
  const figures=await detectFigures(page,viewport,content);
  assert.equal(figures.length,1);assert.match(figures[0].caption,/Experimental results/);assert.ok(figures[0].x<=50&&figures[0].right>=250);
});

// PDF 좌표(아래가 0)로 글자·가로줄을 만들고, 화면 좌표(위가 0) 기준으로 결과를 확인한다.
const viewport={transform:[1,0,0,-1,0,800],scale:1,width:600,height:800};
const text=(str,x,top,width,size=10,fontName='body')=>({str,transform:[size,0,0,size,x,800-top],width,fontName});
const rule=(x0,x1,top)=>[OPS.constructPath,[OPS.stroke,null,[x0,800-top,x1,800-top]]];
const body=(x,from,to,width=240)=>{const lines=[];for(let top=from;top<=to;top+=12)lines.push(text('Lorem ipsum dolor sit amet consectetur adipiscing elit sed do',x,top,width));return lines};
function fakePage(ops,fonts={}){const list=ops.map(o=>o);return {getOperatorList:async()=>({fnArray:list.map(o=>o[0]),argsArray:list.map(o=>o[1])}),commonObjs:{get:id=>({name:fonts[id]||'Times-Roman'})}}}

test('two-column figure and table beside each other are detected separately with captions',async()=>{
  const ops=[[OPS.save,[]],[OPS.transform,[220,0,0,140,60,800-200]],[OPS.paintImageXObject,['image']],[OPS.restore,[]],rule(320,540,82),rule(320,540,100),rule(320,540,158)];
  const items=[text('Figure 1: Left figure results.',50,215,200,9),...body(50,240,400),text('Table 1: Right table results.',310,70,200,9),
    text('Method',330,95,40),text('Score',480,95,30),...[113,126,139,152].flatMap(top=>[text('Model',330,top,40),text('42.0',480,top,25)]),...body(310,185,400)];
  const found=await detectFigures(fakePage(ops),viewport,{items});
  const figure=found.find(f=>f.kind==='figure'),table=found.find(f=>f.kind==='table');
  assert.ok(figure&&table);assert.ok(figure.right<300&&figure.y<70&&figure.bottom>=215);assert.ok(table.x>300&&table.bottom>=158&&table.y<62);
});

test('long tables are detected down to the last rule with their notes',async()=>{
  const rows=Array.from({length:30},(_,i)=>80+i*12);
  const items=[...body(50,20,40,500),text('Table 2: A long table.',50,60,200),...rows.flatMap(top=>[text('Model',80,top,40),text('1.0',300,top,20),text('2.0',450,top,20)]),text('* Averaged over three seeds.',70,456,120,8),...body(50,475,560,500)];
  const found=await detectFigures(fakePage([rule(70,520,70),rule(70,520,445)]),viewport,{items});
  assert.equal(found.length,1);assert.equal(found[0].kind,'table');assert.ok(found[0].bottom>=457&&found[0].y<=50);
});

test('numbered display equations are detected with their number',async()=>{
  const items=[...body(50,100,280,500),text('y = Wx + b',250,300,80,10,'math'),text('(3)',530,300,20),...body(50,320,400,500)];
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items});
  assert.equal(found.length,1);assert.equal(found[0].kind,'equation');assert.equal(found[0].caption,'Equation (3)');assert.ok(found[0].x<=250&&found[0].right>=550&&found[0].y<300&&found[0].bottom>300);
});

test('LaTeX context requires a matching caption and includes references',()=>{
  const tex=String.raw`\begin{figure}\includegraphics{chart}\caption{Experimental results on the benchmark}\label{fig:results}\end{figure}

See Figure \ref{fig:results} for details.`;
  const found=figureSourceContext(tex,'Figure 1: Experimental results on the benchmark');
  assert.match(found,/includegraphics/);assert.match(found,/See Figure/);
  assert.equal(figureSourceContext(tex,'Figure 2: Different geological measurements'), '');
});

test('running headers and page numbers are marked as page furniture',async()=>{
  const {pageFurniture}=await import('../src/pageFurniture.js');
  const items=[text('WeightCLIP: Aligning Datasets and Models',160,54,270,9),{type:'beginMarkedContent'},text('Input',100,60,20,7),text('Body text that is long enough to be a line',50,300,240),text('Footnote: an explanation placed near the bottom of the column',50,715,240,9),text('7',296,740,6)];
  const marked=[...pageFurniture({items},viewport)];
  // 번호는 str이 있는 항목(텍스트 층 글자 칸) 순서: 머리말 0, 그림 글자 1, 본문 2, 각주 3, 쪽 번호 4
  assert.deepEqual(marked.sort(),[0,4]);
});
