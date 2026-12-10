export const MAX_FOLDER_DEPTH=5;

export function folderTree(folders){
  const ids=new Set(folders.map(f=>f.id)),children=new Map();
  for(const f of folders){const parent=ids.has(f.parent_id)?f.parent_id:null;children.set(parent,[...(children.get(parent)||[]),f])}
  const out=[],walk=(parent,depth,path)=>{for(const f of children.get(parent)||[]){const names=[...path,f.name];out.push({...f,depth,path:names.join(' / '),hasChildren:children.has(f.id)});walk(f.id,depth+1,names)}};
  walk(null,0,[]);return out;
}

export function folderAncestors(folders,id){
  const byId=new Map(folders.map(f=>[f.id,f])),out=[];
  for(let f=byId.get(byId.get(id)?.parent_id);f&&out.length<MAX_FOLDER_DEPTH;f=byId.get(f.parent_id))out.unshift(f);
  return out;
}

export function folderSubtree(folders,id){
  const out=new Set([id]);let grew=true;
  while(grew){grew=false;for(const f of folders)if(out.has(f.parent_id)&&!out.has(f.id)){out.add(f.id);grew=true}}
  return out;
}

export function moveTargets(folders,id){
  const tree=folderTree(folders),subtree=folderSubtree(folders,id),own=tree.find(f=>f.id===id);if(!own)return [];
  const height=1+Math.max(...tree.filter(f=>subtree.has(f.id)).map(f=>f.depth))-own.depth;
  return tree.filter(f=>!subtree.has(f.id)&&f.depth+1+height<=MAX_FOLDER_DEPTH);
}

export function folderTotals(folders){
  const out=new Map();
  for(const f of folders){
    const n=f.direct_paper_count||0;if(!n)continue;
    for(const id of [f.id,...folderAncestors(folders,f.id).map(a=>a.id)])out.set(id,(out.get(id)||0)+n);
  }
  return out;
}
