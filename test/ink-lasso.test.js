import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pickStrokes,bounds,clampMove,clampScale,transformStroke} from '../src/inkLasso.js';

const line=(id,points,width=2)=>({id,points,width});

test('the lasso picks strokes with at least half of their points inside it',()=>{
  const lasso=[[.1,.1],[.5,.1],[.5,.5],[.1,.5]];
  const strokes=[line('in',[[.2,.2],[.3,.3]]),line('half',[[.4,.4],[.6,.6]]),line('out',[[.4,.4],[.6,.6],[.7,.7]]),line('far',[[.8,.8]])];
  assert.deepEqual(pickStrokes(strokes,lasso),['in','half']);
  assert.deepEqual(pickStrokes(strokes,[[.1,.1],[.5,.5]]),[]);
});

test('moving and scaling keep the selection on the page and scale width with it',()=>{
  const box=bounds([line('a',[[.2,.3],[.4,.5]])]);
  assert.deepEqual(box,{x0:.2,y0:.3,x1:.4,y1:.5});
  assert.deepEqual(clampMove(box,.9,-.5),[.6,-.3]);
  // 왼쪽 위를 고정하고 오른쪽 아래 모서리를 끌면, 오른쪽(0.4→1) 한계인 3배까지만 커진다.
  assert.equal(clampScale(box,.2,.3,5),Math.min(.8/.2,.7/.2));
  assert.equal(clampScale(box,.2,.3,.01),.1);
  const scaled=transformStroke(line('a',[[.2,.3,.7],[.4,.5,.7]]),{ax:.2,ay:.3,s:2});
  assert.deepEqual(scaled.points.map(p=>p.map(v=>Math.round(v*100)/100)),[[.2,.3,.7],[.6,.7,.7]]);assert.equal(scaled.width,4);
  assert.deepEqual(transformStroke(line('a',[[.2,.3]],1),{dx:.1,dy:-.1}).points.map(p=>p.map(v=>Math.round(v*100)/100)),[[.3,.2]]);
});
