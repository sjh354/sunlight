import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recognize} from '../src/inkShapes.js';

// 600×800 px 페이지에 손으로 그린 듯 흔들린 선을 만들어 판정한다. 점은 페이지 상대 좌표.
const W=600,H=800,wobble=i=>Math.sin(i*1.7)*1.5;
const page=pts=>pts.map(([x,y],i)=>[(x+wobble(i))/W,(y+wobble(i+3))/H,.5]);
const toPx=pts=>pts.map(([x,y])=>[x*W,y*H]);
const bounds=pts=>{const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)].map(Math.round)};

test('a closed round stroke becomes an ellipse through its bounding box',()=>{
  const drawn=page(Array.from({length:60},(_,i)=>[300+100*Math.cos(i/59*2*Math.PI*1.03),400+60*Math.sin(i/59*2*Math.PI*1.03)]));
  const shape=toPx(recognize(drawn,W,H));
  assert.ok(shape.length>24);
  const [x0,y0,x1,y1]=bounds(shape);assert.ok(Math.abs(x0-200)<=4&&Math.abs(x1-400)<=4&&Math.abs(y0-340)<=4&&Math.abs(y1-460)<=4,`${x0},${y0},${x1},${y1}`);
  assert.ok(shape.every(p=>p.length===2));
});

test('a closed boxy stroke becomes an axis-aligned rectangle',()=>{
  const corners=[[100,100],[300,100],[300,220],[100,220],[102,104]],drawn=[];
  for(let c=1;c<corners.length;c++)for(let k=0;k<20;k++){const a=corners[c-1],b=corners[c];drawn.push([a[0]+(b[0]-a[0])*k/20,a[1]+(b[1]-a[1])*k/20])}
  const shape=toPx(recognize(page(drawn),W,H));
  const [x0,y0,x1,y1]=bounds(shape);assert.ok(Math.abs(x0-100)<=3&&Math.abs(x1-300)<=3&&Math.abs(y0-100)<=3&&Math.abs(y1-220)<=3,`${x0},${y0},${x1},${y1}`);
  // 모든 점이 사각형 테두리 위에 있다.
  assert.ok(shape.every(([x,y])=>Math.min(Math.abs(x-x0),Math.abs(x-x1),Math.abs(y-y0),Math.abs(y-y1))<1));
});

test('a line with a hook at its end becomes an arrow from the start to the farthest point',()=>{
  const drawn=[...Array.from({length:30},(_,i)=>[100+200*i/29,300]),[290,290],[280,282],[292,296],[300,300],[290,310],[282,318]];
  const shape=toPx(recognize(page(drawn),W,H));
  const tip=shape.reduce((a,b)=>b[0]>a[0]?b:a);assert.ok(Math.abs(tip[0]-300)<=3&&Math.abs(tip[1]-300)<=3,String(tip));
  // 화살촉 두 갈래가 축 위아래로 갈라진다.
  assert.ok(shape.some(([x,y])=>x<298&&y<294)&&shape.some(([x,y])=>x<298&&y>306));
});

test('an open wavy stroke becomes a straight line from its first to last point, keeping pressure; tiny strokes stay as drawn',()=>{
  const drawn=page(Array.from({length:30},(_,i)=>[100+200*i/29,300+8*Math.sin(i/3)]));
  const line=recognize(drawn,W,H);assert.equal(line.length,2);assert.deepEqual(line,[drawn[0],drawn.at(-1)]);
  assert.equal(recognize(page([[100,100],[103,102],[105,101]]),W,H),null);
});
