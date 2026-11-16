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

test('an equation found from its preceding sentence stops before a "where" line full of inline math and the short last line of that paragraph',async()=>{
  // 원문에서 수식 바로 뒤가 "where $…$"라 뒤 문장 기준이 비면, 수식 글자가 많은 "where" 줄과 문단의 짧은 끝줄이 본문으로 판정되지 않아 수식에 붙던 문제.
  const items=[...body(50,100,268,500),text('gives this advantage to every token in the clipped objective,',50,280,500),text('L = E 1/n sum min(rho A, clip(rho)) A',180,300,260,10,'math'),text('(2)',530,300,20),
    text('where',50,320,25),text('ρji = πθ(yji | x, y<ji) / πθold(yji | x, y<ji)',80,320,200,10,'math'),text('is the importance ratio for token j. GRPO optionally adds a KL',285,320,265),
    text('penalty to the reference model, weighted by',50,332,200),text('Self-Distillation Fine-Tuning. For on-policy distillation we use SDFT in which',50,352,500),...body(50,364,440,500)];
  const page=()=>fakePage([],{math:'ABCDEF+CMMI10'}),before={numbers:['2'],tex:'L = x',before:'every token in the clipped objective,',after:''};
  // 줄 모양(단 왼쪽 끝에서 시작하는 문장 줄)만으로 멈추는 경우와, 원문의 인라인 수식 뒤 평문으로 끝을 찾는 경우
  for(const equation of [before,{...before,afterNext:'is the importance ratio for token',afterLead:'where'}]){
    const found=await detectFigures(page(),viewport,{items},null,{equations:[equation]});
    assert.equal(found.length,1);assert.equal(found[0].caption,'Equation (2): L = x');assert.ok(found[0].y<=292&&found[0].bottom>=300&&found[0].bottom<310,`bottom ${found[0].bottom}`);
  }
});

test('ink growth of an equation stops at the short last line of the paragraph just above',async()=>{
  // 줄 간격이 좁아 수식 잉크와 바로 위 문단 끝줄("student weights θ,") 사이 빈칸이 멈춤 기준보다 작아도 그 줄로 넘어가지 않는다.
  const items=[...body(50,100,300,500),text('student weights θ,',50,318,80),text('θT ← (1 − γ)θT + γθ,',230,334,120,10,'math'),text('(3)',530,334,20),...body(50,358,440,500)];
  const marks=[...Array.from({length:17},(_,i)=>[100+i*12-10,100+i*12+2]),[309,321],[323,337],...Array.from({length:8},(_,i)=>[358+i*12-10,358+i*12+2])];
  const ink=()=>y=>marks.some(([a,b])=>y>=a&&y<=b);
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items},ink);
  assert.equal(found.length,1);assert.equal(found[0].caption,'Equation (3)');assert.ok(found[0].y>=319&&found[0].bottom>=336,`y ${found[0].y}`);
});

test('ink growth stops at a neighbouring sentence even when a tall bracket makes the equation box overlap it',async()=>{
  // 큰 괄호(글자 크기 18) 때문에 수식 줄 상자가 위 문장 줄 상자와 겹쳐도, 위 문장 줄은 경계로 쓰여 잉크가 그 줄로 넘어가지 않는다.
  const items=[...body(50,100,288,500),text('state operation. The disturbance activation signal is defined as',50,300,500),text('A(t) = [ x(t) + y(t) ]',230,316,120,18,'math'),text('(4)',530,316,20),...body(50,340,440,500)];
  const marks=[...Array.from({length:17},(_,i)=>[100+i*12-10,100+i*12+2]),[291,302],[303.5,319],...Array.from({length:9},(_,i)=>[340+i*12-10,340+i*12+2])];
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items},()=>y=>marks.some(([a,b])=>y>=a&&y<=b));
  assert.equal(found.length,1);assert.equal(found[0].caption,'Equation (4)');assert.ok(found[0].y>=297,`y ${found[0].y}`);
});

test('an equation anchored only by the sentence after it does not take the running header above it',async()=>{
  // 앞 페이지 끝 수식의 뒤 문장이 이 페이지 첫 줄에 맞아도, 그 위 머리말(문장)만으로 된 묶음은 수식이 아니다.
  const items=[text('ArchSpace: Recording, Reviewing, and Referencing LLM Architecture Research',150,60,300,9),text('which is minimized jointly over all codes in the batch and more',50,90,500),...body(50,102,400,500)];
  const found=await detectFigures(fakePage([]),viewport,{items},null,{equations:[{numbers:[],tex:'z = w',before:'',after:'which is minimized jointly over all codes'}]});
  assert.equal(found.length,0);
});

test('a numbered equation whose variable names look like words is kept whole when anchored by its preceding sentence',async()=>{
  // 수식 글꼴을 모르는 PDF에서 "L = DKL pdest asrc ptarg lambda sparse (3)"는 낱말이 많아 보여도 식 번호가 있으므로 문장 줄이 아니다.
  const items=[...body(50,100,268,500),text('distributions produced in the target run. Formally, the loss is:',50,280,500),text('1 X 1 X',110,296,200),
    text('L = DKL pdest asrc ptarg lambda sparse maskj',95,308,400),text('(3)',530,308,20),text('x in B',120,320,40),text('Distillation also helps when the student samples its own responses here',50,340,500),...body(50,352,440,500)];
  const found=await detectFigures(fakePage([]),viewport,{items},null,{equations:[{numbers:['3'],tex:'L = x',before:'produced in the target run. Formally, the loss is:',after:''}]});
  assert.equal(found.length,1);assert.ok(found[0].y<=290&&found[0].bottom>=320&&found[0].bottom<330,`${found[0].y}-${found[0].bottom}`);
});

test('an equation anchored by the sentence after it ignores a symbol of that sentence set on its own row and stops at a short sentence line above',async()=>{
  // 아래 문장 "Since the dimension of ΞΞ …"의 굵은 Ξ가 따로 떨어진 줄과, 위 문단의 짧은 끝줄("for a b. Using (58), we obtain:")은 수식이 아니다.
  const items=[...body(50,100,256,500),text('for a b. Using (58), we obtain:',50,268,150),text('a Q b = a V b − a W b',200,290,180,10,'math'),text('= a H b − tr(W H b a)',200,306,180,10,'math'),text('(60)',525,306,25),
    text('Ξ',140,329,8,13,'math'),text('Since the dimension of the matrix is 2K, its asymptotic behavior can be',50,328,500),...body(50,340,440,500)];
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items},null,{equations:[{numbers:['60'],tex:'a = b',before:'',after:'Since the dimension of the matrix is'}]});
  assert.equal(found.length,1);assert.ok(found[0].y>=271&&found[0].bottom<=318,`${found[0].y}-${found[0].bottom}`);
});

test('an equation stops at a numbered section heading, an inline-math-heavy sentence and an indented list line',async()=>{
  const page=()=>fakePage([],{math:'ABCDEF+CMMI10'});
  // 수식 뒤 문장으로만 찾을 때 위로 넓히다가, 인라인 수식이 대부분인 문장 줄("Π X. For every v ∈ R, since …")에서 멈춘다.
  let items=[...body(50,100,256,500),text('Π',50,268,10,10,'math'),text('X. For every',62,268,60),text('v ∈ R, M − M ⪰ 0, Π M Π = Σ μ e e,',125,268,200,10,'math'),text('and',330,268,20),
    text('v A v = (Π v) M (Π v) ≤ (Π v) M (Π v) ≤ n',150,290,300,10,'math'),text('Hence, since projections do not increase norms, we have the bound',50,312,500),...body(50,324,440,500)];
  let found=await detectFigures(page(),viewport,{items},null,{equations:[{numbers:[],tex:'v = w',before:'',after:'Hence, since projections do not increase norms'}]});
  assert.equal(found.length,1);assert.ok(found[0].y>=271,`sentence ${found[0].y}`);
  // 아래의 번호 붙은 절 제목("3.3 Continuous Actions")은 수식에 붙지 않는다.
  items=[...body(50,100,256,500),text('relaxation of the conjunction whose logarithm is',50,268,300),text('log P(safe | w) = Σ softplus(−β m) − softplus(−β s)',150,290,300,10,'math'),text('(5)',530,302,20),
    text('3.3 Continuous Actions: A Reparameterized',50,322,300,12),text('Monte Carlo Surrogate',50,336,150,12),text('The construction of Yang trains through a shielded policy whose normalizer',50,352,500),...body(50,364,440,500)];
  found=await detectFigures(page(),viewport,{items},null,{equations:[{numbers:['5'],tex:'p = q',before:'',after:'The construction of Yang trains'}]});
  assert.equal(found.length,1);assert.ok(found[0].bottom<=314,`heading ${found[0].bottom}`);
  // 가운데 놓인 IEEE 형식 절 제목("III. ENERGY EFFICIENCY PROBLEM FORMULATION")도 수식에 붙지 않는다.
  items=[...body(50,100,256,500),text('relaxation of the conjunction whose logarithm is',50,268,300),text('log P(safe | w) = Σ softplus(−β m) − softplus(−β s)',150,290,300,10,'math'),text('(5)',530,302,20),
    text('III. ENERGY EFFICIENCY PROBLEM FORMULATION',170,322,260),text('The construction of Yang trains through a shielded policy whose normalizer',50,340,500),...body(50,352,440,500)];
  found=await detectFigures(page(),viewport,{items},null,{equations:[{numbers:['5'],tex:'p = q',before:'',after:'The construction of Yang trains'}]});
  assert.equal(found.length,1);assert.ok(found[0].bottom<=314,`ieee heading ${found[0].bottom}`);
  // 번호 목록 안에서 목록 들여쓰기로 시작하는 문장 줄("i is good for x and that")은 수식이 아니다.
  items=[...body(50,100,232,500),text('3. Color validation and rank recovery. Compute f(x) and f(u) for every u in N(x). Require that',62,244,488),text('i is good for x and that',80,256,110),
    text('η = f(x) mod p',250,276,100,10,'math'),text('Determine the zero-based rank of the prime in the good set of x here:',80,296,470),...body(80,308,440,470)];
  found=await detectFigures(page(),viewport,{items},null,{equations:[{numbers:[],tex:'e = f',before:'',after:'Determine the zero-based rank of the prime'}]});
  assert.equal(found.length,1);assert.ok(found[0].y>=259,`list ${found[0].y}`);
});

test('a numbered display row takes the unnumbered rows of the same equation set near the left edge, up to the sentence line',async()=>{
  // align의 번호 없는 첫 줄("n d ≡ n log(1 + n/a), T1 ≡ X")이 왼쪽 가까이에서 시작해도, 위 "where" 줄 전까지 같은 수식으로 잡는다.
  const items=[...body(50,100,256,500),text('where',50,268,30),text('n d ≡ n log(1 + n/a) + P, T1 ≡ X, T2 ≡ Y,',60,286,300,10,'math'),text('T3 ≡ − P, T4 ≡ Q.',330,302,120,10,'math'),text('(33)',525,302,25),
    text('By the bound on r in the previous step, the gap is controlled by the sum.',50,324,500),...body(50,336,440,500)];
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items});
  assert.equal(found.length,1);assert.ok(found[0].y<=277&&found[0].y>=270&&found[0].bottom>=302&&found[0].bottom<314,`${found[0].y}-${found[0].bottom}`);
});

test('an end found from the plain words after inline math is cut before a sentence line inside the range',async()=>{
  // 뒤 문장 평문("follows by decomposing")이 Proof 문장 다음 줄에 맞아 범위 끝에 "Proof." 줄과 그 줄의 큰 기호 조각(Σ K)이 끼어도, 묶음을 버리지 않고 그 앞까지 잡는다.
  const items=[...body(50,100,256,500),text('Under the setting of Lemma 1, the following approximations holds true:',50,268,500),text('E[a H s v U b]',62,286,120,10,'math'),text('≍ c σ Σ a u b,',220,300,120,10,'math'),text('(72)',525,300,25),
    text('Proof. The approximation in (72) is obtained by the following steps, namely',50,322,500),text('Σ K',300,326.6,20,10,'math'),text('follows by decomposing H s and then computing the expectation',50,334,500),...body(50,346,440,500)];
  const equation={numbers:['72'],tex:'E = c',before:'the following approximations holds true:',after:'',afterNext:'follows by decomposing',afterLead:''};
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items},null,{equations:[equation]});
  assert.equal(found.length,1);assert.equal(found[0].caption,'Equation (72): E = c');assert.ok(found[0].y<=277&&found[0].bottom<314,`${found[0].y}-${found[0].bottom}`);
});

test('the top row of a matrix close under a short sentence line stays in the equation',async()=>{
  // 행렬 윗줄("1 0")이 큰 괄호로 글자 상자가 커져 바로 위 짧은 문장 줄("the system")과 높이가 겹쳐도, 기준선이 한 줄 떨어져 있고 그 줄의 가로 범위 밖이면 문장의 조각이 아니다.
  const items=[...body(50,100,244,500),text('and x yields the multiplier for the constraint x = x as the solution of',50,256,500),text('the system',50,268,60),text('1 0',230,277,30,18,'math'),
    text('(K | b) / ( ) = (−P | −P p − x).',150,286,250,10,'math'),text('(15)',525,286,25),text('0 P',230,296,30,10,'math'),text('The Schur complements (10) and (15) are equal because the',50,316,500),...body(50,328,440,500)];
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items});
  assert.equal(found.length,1);assert.ok(found[0].y<=270.5&&found[0].bottom>=296,`${found[0].y}-${found[0].bottom}`);
});

test('a wide equation row whose variable names look like words and a brace beside a short sentence line stay in the equation',async()=>{
  // 수식 글꼴을 모르는 PDF에서 "= Ps tk FsH + Ps tk (Fn + Fsv) tk"는 두 글자 토큰이 많아도 영어 낱말이 없으므로 문장 줄이 아니다.
  let items=[...body(50,100,256,500),text('Then the mean squared error of the combined estimate becomes',50,268,500),text('E[|g y|] = E[h C s h] + E[h C v h]',150,286,300),
    text('= Ps tk FsH tk + Ps tk (Fn + Fsv) tk',90,302,400),text('+ lambda ab ek fk D, (88)',150,318,350),text('(88)',525,318,25),text('As a result, combining the asymptotic expressions of the terms gives',50,340,500),...body(50,352,440,500)];
  let found=await detectFigures(fakePage([]),viewport,{items},null,{equations:[{numbers:['88'],tex:'E = F',before:'of the combined estimate becomes',after:''}]});
  assert.equal(found.length,1);assert.ok(found[0].y<=278&&found[0].bottom>=318&&found[0].bottom<330,`wide ${found[0].y}-${found[0].bottom}`);
  // 큰 중괄호가 왼쪽의 짧은 문장 줄("will output")과 높이가 겹쳐도, 그 줄의 가로 범위 밖이면 문장의 조각이 아니다.
  items=[...body(50,100,256,500),text('will output',50,268,50,11),text('{',277,273,8,10,'math'),text('0 if N(t) ≤ k',285,282,70,11,'math'),text('y =',253,290,22,11,'math'),text('1 otherwise.',285,298,60,11,'math'),
    text('with probability one, which completes the description of the adversary here.',50,318,500),...body(50,330,440,500)];
  found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items},null,{equations:[{numbers:[],tex:'y = c',before:'',after:'with probability one, which completes'}]});
  assert.equal(found.length,1);assert.ok(found[0].y<=265,`brace ${found[0].y}`);
});

test('short sentence lines starting at the margin with a capitalized word or an inline-math-heavy clause are not added to an equation',async()=>{
  // 수식 앞뒤에 바로 붙은 "Hence," 한 낱말 줄과 "where g := (A − B Θ) z − B K B ρ z." 줄은 문장이다.
  const items=[...body(50,100,256,500),text('Hence,',50,268,35),text('E ‖V‖ = n N + P Σ X,',200,286,150,10,'math'),text('(31)',525,286,25),
    text('where',50,304,28),text('g := (A − B Θ) z − B K B ρ z.',82,304,170,10,'math'),...body(50,320,440,500)];
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items});
  assert.equal(found.length,1);assert.ok(found[0].y>=271&&found[0].bottom<=297,`${found[0].y}-${found[0].bottom}`);
});

test('a cases equation whose rows read like sentences is detected from its numbered middle row',async()=>{
  // "G ∼ { N(0.03, 0.01) if s is in the top fraction (high importance), / N(−0.03, 0.01) otherwise (low importance)." 위아래 줄은 낱말이 많아도 들여 쓴 수식 줄이다.
  const items=[...body(50,100,256,500),text('weight is above or below the quantile of s:',50,268,250),text('N(0.03, 0.01) if s is in the top fraction of weights (high importance),',200,284,300),
    text('G ∼ {',150,292,40,12,'math'),text('(8)',530,292,20),text('N(−0.03, 0.01) otherwise (low importance).',200,300,200),text('At our default setting, this zeros approximately the following fraction of weights',50,322,500),...body(50,334,440,500)];
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items});
  assert.equal(found.length,1);assert.equal(found[0].caption,'Equation (8)');assert.ok(found[0].y<=275&&found[0].bottom>=300&&found[0].bottom<314,`${found[0].y}-${found[0].bottom}`);
});

test('a display row slightly overlapping a short sentence line on its left is still an equation',async()=>{
  // 큰 기호로 수식 줄 상자가 위의 짧은 줄("Thus,")과 높이가 겹쳐도, 그 줄의 가로 범위 밖에 있으면 문장 속 수식이 아니다.
  const items=[...body(50,100,256,500),text('Thus,',50,268,30),text('T ≤ T + (r + 1) T + O(Q (r + 1) K).',180,278,240,14,'math'),text('(16)',525,278,25),
    text('This bound includes all neighborhood enumerations needed for the nested color evaluations.',50,298,500),...body(50,310,440,500)];
  const found=await detectFigures(fakePage([],{math:'ABCDEF+CMMI10'}),viewport,{items});
  assert.equal(found.length,1);assert.equal(found[0].caption,'Equation (16)');
});

test('an uncaptioned table with math cells between equal horizontal rules is not an equation',async()=>{
  // 캡션 없이 본문에 놓인 작은 표(위아래 같은 폭의 가로줄 사이의 수식 칸)는 디스플레이 수식이 아니다.
  const ops=[rule(150,450,262),rule(150,450,278),rule(150,450,316)];
  const items=[...body(50,100,244,500),text('Matching',160,274,40),text('First edge',240,274,45),text('Second edge',360,274,55),
    text('A1',170,292,10,10,'math'),text('R12 = X1',240,292,40,10,'math'),text('R34 = X1 − D1',360,292,60,10,'math'),text('A2',170,308,10,10,'math'),text('R13 = X2',240,308,40,10,'math'),text('R24 = X2 − D2',360,308,60,10,'math'),
    text('The public values are functions of the six edge variables, and the table',50,330,500),...body(50,342,440,500)];
  const found=await detectFigures(fakePage(ops,{math:'ABCDEF+CMMI10'}),viewport,{items});
  assert.ok(!found.some(f=>f.kind==='equation'),JSON.stringify(found));
});

test('lines over a raster image are not taken as an equation',async()=>{
  // 그림 속 라벨(수식 글꼴, 가운데 놓임) 바로 아래·옆에 이미지가 붙어 있으면, 단 폭으로 잡을 영역이 이미지와 겹치므로 수식이 아니다.
  const ops=[[OPS.save,[]],[OPS.transform,[60,0,0,60,420,800-174]],[OPS.paintImageXObject,['image']],[OPS.restore,[]]];
  const items=[...body(50,40,60,500),text('z0 x0',300,110,60,10,'math'),text('(1)',530,110,20),...body(50,200,300,500)];
  const marks=[...Array.from({length:3},(_,i)=>[40+i*12-10,40+i*12+2]),[100,113],[114,174]];
  const found=await detectFigures(fakePage(ops,{math:'ABCDEF+CMMI10'}),viewport,{items},()=>y=>marks.some(([a,b])=>y>=a&&y<=b));
  assert.ok(!found.some(f=>f.kind==='equation'),JSON.stringify(found));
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

test('a large caption-less image under body text is a watermark, not a figure',async()=>{
  // 본문 문단이 이미지 위에 겹쳐 있으면 워터마크다. 본문이 겹치지 않은 같은 크기 이미지는 그림 후보로 남는다.
  const image=top=>[[OPS.save,[]],[OPS.transform,[300,0,0,250,150,800-top]],[OPS.paintImageXObject,['image']],[OPS.restore,[]]];
  const watermark=await detectFigures(fakePage(image(400)),viewport,{items:body(50,100,500,500)});
  assert.ok(!watermark.some(f=>f.kind==='figure'),JSON.stringify(watermark));
  const figure=await detectFigures(fakePage(image(400)),viewport,{items:[...body(50,40,130,500),...body(50,420,500,500)]});
  assert.equal(figure.filter(f=>f.kind==='figure').length,1,JSON.stringify(figure));
});
