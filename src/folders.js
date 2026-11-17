// 폴더 트리 계산. 폴더는 {id,name,parent_id}이고 parent_id가 없으면 맨 위 폴더다.
export const MAX_FOLDER_DEPTH=5;

// 트리 순서(상위 다음에 하위, 같은 층은 서버가 준 이름순)로 펼친다. depth는 맨 위가 0, path는 'a / b'.
export function folderTree(folders){
  const ids=new Set(folders.map(f=>f.id)),children=new Map();
  for(const f of folders){const parent=ids.has(f.parent_id)?f.parent_id:null;children.set(parent,[...(children.get(parent)||[]),f])}
  const out=[],walk=(parent,depth,path)=>{for(const f of children.get(parent)||[]){const names=[...path,f.name];out.push({...f,depth,path:names.join(' / '),hasChildren:children.has(f.id)});walk(f.id,depth+1,names)}};
  walk(null,0,[]);return out;
}

// 상위 폴더들(맨 위부터).
export function folderAncestors(folders,id){
  const byId=new Map(folders.map(f=>[f.id,f])),out=[];
  for(let f=byId.get(byId.get(id)?.parent_id);f&&out.length<MAX_FOLDER_DEPTH;f=byId.get(f.parent_id))out.unshift(f);
  return out;
}

// 자기 자신과 모든 하위 폴더의 id.
export function folderSubtree(folders,id){
  const out=new Set([id]);let grew=true;
  while(grew){grew=false;for(const f of folders)if(out.has(f.parent_id)&&!out.has(f.id)){out.add(f.id);grew=true}}
  return out;
}

// 폴더를 옮길 수 있는 곳: 자기와 하위 폴더를 빼고, 옮긴 뒤 가장 깊은 하위 폴더가 5단계를 넘지 않는 폴더.
export function moveTargets(folders,id){
  const tree=folderTree(folders),subtree=folderSubtree(folders,id),own=tree.find(f=>f.id===id);if(!own)return [];
  const height=1+Math.max(...tree.filter(f=>subtree.has(f.id)).map(f=>f.depth))-own.depth;
  return tree.filter(f=>!subtree.has(f.id)&&f.depth+1+height<=MAX_FOLDER_DEPTH);
}

// 폴더마다 든 논문 수(하위 폴더 포함). 서버가 폴더마다 바로 든 논문 수(paper_count)를 주고, 여기서 상위 폴더로 더한다.
export function folderTotals(folders){
  const out=new Map();
  for(const f of folders){
    const n=f.paper_count||0;if(!n)continue;
    for(const id of [f.id,...folderAncestors(folders,f.id).map(a=>a.id)])out.set(id,(out.get(id)||0)+n);
  }
  return out;
}
