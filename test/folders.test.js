import {test} from 'node:test';
import assert from 'node:assert/strict';
import {folderAncestors,folderCounts,folderSubtree,folderTree,moveTargets} from '../src/folders.js';

const f=(id,name,parent_id=null)=>({id,name,parent_id});
const folders=[f('a','A'),f('b','B'),f('a1','A1','a'),f('a2','A2','a'),f('a11','A11','a1')];

test('folder tree lists parents before children with paths and depths',()=>{
  assert.deepEqual(folderTree(folders).map(x=>[x.path,x.depth,x.hasChildren]),[['A',0,true],['A / A1',1,true],['A / A1 / A11',2,false],['A / A2',1,false],['B',0,false]]);
  assert.deepEqual(folderAncestors(folders,'a11').map(x=>x.id),['a','a1']);
  assert.deepEqual([...folderSubtree(folders,'a1')].sort(),['a1','a11']);
});

test('move targets exclude the folder, its subfolders, and places that would pass five levels',()=>{
  // 지금 상위 폴더(A)는 대화상자의 처음 선택값이라 목록에 남는다.
  assert.deepEqual(moveTargets(folders,'a1').map(x=>x.id),['a','a2','b']);
  const chain=[f('c1','C1'),f('c2','C2','c1'),f('c3','C3','c2'),f('c4','C4','c3'),f('d','D'),f('d1','D1','d')];
  // D(2단계)를 옮기면 C3 아래까지만 5단계 안에 든다.
  assert.deepEqual(moveTargets(chain,'d').map(x=>x.id),['c1','c2','c3']);
});

test('folder counts include papers in subfolders and ignore deleted folders',()=>{
  const papers=[{folders:['a11']},{folders:['a1']},{folders:['b']},{folders:[]},{folders:['gone']}];
  assert.deepEqual(Object.fromEntries(folderCounts(folders,papers)),{a:2,a1:2,a11:1,b:1});
});
