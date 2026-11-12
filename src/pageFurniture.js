import {Util} from 'pdfjs-dist';

// 쪽마다 반복되는 머리말(논문 제목·학회명)과 꼬리말(쪽 번호)은 설명·하이라이트 대상이 아니다.
// 기준선이 위 8.5% 안에 있는 긴 가로 글줄(공백 빼고 15자 이상, 그림 맨 위의 짧은 글자는 제외)과
// 기준선이 아래 8% 안에 있는 짧은 가로 글줄(30자 이하, 쪽 번호 등)을 머리말·꼬리말로 본다.
// 돌려주는 값은 텍스트 층 글자 칸 순서(str이 있는 항목 순서)의 번호다.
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
