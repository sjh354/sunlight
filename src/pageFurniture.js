import {Util} from 'pdfjs-dist';

export function pageFurniture(content,viewport){
  const rows=new Map(),height=viewport.height;
  content.items.filter(item=>item.str!==undefined).forEach((item,index)=>{
    if(!item.str.trim())return;
    const m=Util.transform(viewport.transform,item.transform);
    if(Math.abs(m[1])>Math.abs(m[0]))return;
    const zone=m[5]<height*.085?'top':m[5]>height*.92?'bottom':null;if(!zone)return;
    const key=`${zone}:${Math.round(m[5]/3)}`;if(!rows.has(key))rows.set(key,{zone,indices:[],text:''});
    const row=rows.get(key);row.indices.push(index);row.text+=item.str;
  });
  const furniture=new Set();
  for(const row of rows.values()){const length=row.text.replace(/\s/g,'').length;if(row.zone==='top'?length>=15:length<=30)for(const index of row.indices)furniture.add(index)}
  return furniture;
}
