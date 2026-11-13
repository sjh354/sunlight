import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OPS} from 'pdfjs-dist';
import {detectFigures,learnMathFonts} from '../src/pdfFigures.js';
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

const frame=(x0,top,x1,bottom)=>[OPS.constructPath,[OPS.stroke,null,[x0,800-bottom,x1,800-top]]];

test('captions with a bold lead-in and no punctuation after the number are detected',async()=>{
  // "Figure 6 Overview of the refiner." 굵은 제목과 설명이 다른 글꼴로 이어지고 번호 뒤 구두점이 없다.
  const items=[text('Encoder',120,150,40,7,'label'),text('Decoder',400,150,40,7,'label'),
    text('Figure 6 Overview of the refiner.',50,300,150,9,'bold'),text('Code embeddings condition a flow decoder through context.',205,300,330,9,'cap'),
    text('tokens and spatial residuals with a one-step student.',50,311,480,9,'cap'),...body(50,340,496,500),
    // 문단 첫머리의 본문 언급은 뒤에 다른 글꼴(수식)이 이어져도 캡션이 아니다.
    text('Table 2 shows that the model achieves strong results on',50,520,330),text('x',382,520,6,10,'math'),...body(50,532,600,500)];
  const found=await detectFigures(fakePage([frame(60,80,540,280)],{bold:'Bold',cap:'Regular',label:'Regular',math:'CMMI10'}),viewport,{items});
  const figures=found.filter(f=>f.kind!=='equation');
  assert.equal(figures.length,1);assert.equal(figures[0].kind,'figure');assert.match(figures[0].caption,/^Figure 6 Overview of the refiner\. Code embeddings/);
  assert.ok(figures[0].y<=80&&figures[0].bottom>=311);
});

test('a framed abstract above a figure is not taken into the figure',async()=>{
  const items=[text('A Paper Title',200,60,200,16),...body(80,90,230,440),text('Figure 1: Overview of the method.',50,495,200,9),...body(50,520,700,500)];
  const ops=[frame(60,40,540,250),frame(60,265,540,480),[OPS.save,[]],[OPS.transform,[440,0,0,180,80,800-460]],[OPS.paintImageXObject,['image']],[OPS.restore,[]]];
  const found=await detectFigures(fakePage(ops),viewport,{items});
  assert.equal(found.length,1);assert.equal(found[0].kind,'figure');assert.ok(found[0].y>=255&&found[0].y<=265&&found[0].bottom>=495);
});

test('captions listed in the LaTeX source are recognized even without punctuation or a font change',async()=>{
  const items=[text('Encoder',120,150,40,7),text('Figure 3 Overview of the pipeline used in all experiments',50,300,300,9),...body(50,330,500,500)];
  const page=()=>fakePage([frame(60,80,540,280)]);
  assert.equal((await detectFigures(page(),viewport,{items})).length,0);
  const found=await detectFigures(page(),viewport,{items},null,{captions:[{kind:'table',text:'Overview of the pipeline used in all experiments'},{kind:'figure',text:'Overview of the pipeline used in all experiments'}]});
  assert.equal(found.length,1);assert.equal(found[0].kind,'figure');assert.ok(found[0].y<=80&&found[0].bottom>=300);
});

test('an included figure (form XObject) bounds the figure even when its contents leave a large gap',async()=>{
  // 그림 파일을 통째로 넣으면 PDF에 범위(bbox)를 가진 묶음으로 남는다. 안의 이미지와 위쪽 글자 사이가 멀어도 묶음 범위로 잡는다.
  const items=[text('Input prompt',100,90,60,7),text('Figure 4: Qualitative samples.',50,300,150,9),...body(50,330,500,500)];
  const ops=[[OPS.paintFormXObjectBegin,[[1,0,0,1,0,0],[60,800-280,540,800-80]]],[OPS.save,[]],[OPS.transform,[440,0,0,80,80,800-280]],[OPS.paintImageXObject,['image']],[OPS.restore,[]],[OPS.paintFormXObjectEnd,[]]];
  const found=await detectFigures(fakePage(ops),viewport,{items});
  assert.equal(found.length,1);assert.equal(found[0].kind,'figure');assert.ok(found[0].y<=80&&found[0].bottom>=300);
});

test('display equations listed in the LaTeX source are found between the surrounding sentences and carry their TeX',async()=>{
  // 수식 기호가 적은 번호 없는 수식은 규칙으로 잡히지 않지만, 원문의 앞뒤 문장 사이에 있으면 수식이다.
  const items=[...body(50,100,268,500),text('The mean residuals yield two unit directions and their combination,',50,280,500),text('Ltotal = Lrec + Lalign',220,300,120),
    text('which is minimized jointly over all codes in the batch and more',50,320,500),...body(50,332,400,500),text('y = Wx + b',250,420,80,10,'math'),text('(1)',530,420,20),...body(50,440,520,500)];
  const page=()=>fakePage([],{math:'ABCDEF+CMMI10'});
  assert.deepEqual((await detectFigures(page(),viewport,{items})).map(f=>f.caption),['Equation (1)']);
  const equations=[{numbers:[],tex:'L = L_r + L_a',before:'yield two unit directions and their combination,',after:'which is minimized jointly over all codes'},{numbers:['1'],tex:'y = Wx + b',before:'',after:''}];
  const found=await detectFigures(page(),viewport,{items},null,{equations});
  assert.equal(found.length,2);
  const plain=found.find(f=>f.caption==='L = L_r + L_a');assert.ok(plain&&plain.kind==='equation'&&plain.y<=290&&plain.y>=282&&plain.bottom>=300&&plain.bottom<=312);
  assert.ok(found.some(f=>f.caption==='Equation (1): y = Wx + b'));
});

test('an equation found from the preceding sentence alone keeps narrow lines whose variable names look like words',async()=>{
  // 글꼴 이름을 모르면 "kt = arg min zt ek"도 낱말 5개로 보이지만, 좁게 가운데 놓인 줄은 본문이 아니므로 수식에 이어 붙인다.
  const items=[...body(50,100,268,500),text('Quantization selects the nearest entry and concatenates the selected embeddings:',50,280,500),text('ct = Concat ek',230,300,90),text('kt = arg min zt ek',220,312,110),
    text('Here kt is the discrete index tuple used by the decoder later on',50,340,500),...body(50,352,420,500)];
  const found=await detectFigures(fakePage([]),viewport,{items},null,{equations:[{numbers:[],tex:'k_t = c_t',before:'nearest entry and concatenates the selected embeddings:',after:''}]});
  assert.equal(found.length,1);assert.equal(found[0].caption,'k_t = c_t');assert.ok(found[0].y<=292&&found[0].bottom>=312&&found[0].bottom<330);
});

test('math fonts learned from numbered equations find unnumbered equations set in the same hidden font',async()=>{
  // 글꼴 이름이 숨겨져(ABCDEF+F12) 수식 글꼴인지 모를 때, 번호 붙은 수식에 쓰인 글꼴을 이 문서의 수식 글꼴로 배운다.
  const eq=text('uloop hloop hend',230,300,90,10,'F12'),first=[...body(50,100,280,500),eq,text('(1)',530,300,15),...body(50,320,400,500)],second=[...body(50,100,280,500),eq,...body(50,320,400,500)];
  const pdfPage=items=>({...fakePage([],{F12:'ABCDEF+F12'}),getTextContent:async()=>({items}),getViewport:()=>viewport});
  const fonts=await learnMathFonts({numPages:2,getPage:async n=>pdfPage([first,second][n-1])});
  assert.ok(fonts.has('F12')&&!fonts.has('body'));
  assert.equal((await detectFigures(pdfPage(second),viewport,{items:second})).length,0);
  const found=await detectFigures(pdfPage(second),viewport,{items:second},null,{mathFonts:fonts});
  assert.equal(found.length,1);assert.equal(found[0].kind,'equation');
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
