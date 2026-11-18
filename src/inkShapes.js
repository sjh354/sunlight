// 그은 채 멈췄을 때 선 모양을 알아본다(화면 px로 판정). 닫힌 선은 사각형·원(타원), 끝에서 꺾여 돌아온 선은 화살표, 그 밖은 시작점~끝점 직선.
// 돌려주는 점은 페이지 상대 좌표다. 도형은 필압 없이 촘촘한 점으로 만든다(선 보정이 모서리를 깎지 않게). 너무 짧으면 null.
const gap=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),mean=values=>values.reduce((a,b)=>a+b,0)/values.length;
export function recognize(points,w,h){
  const px=points.map(([x,y])=>[x*w,y*h]),back=([x,y])=>[x/w,y/h],first=px[0],last=px.at(-1);
  const dense=corners=>corners.flatMap((c,i)=>{if(!i)return [back(c)];const prev=corners[i-1],n=Math.max(1,Math.ceil(gap(prev,c)/3));return Array.from({length:n},(_,k)=>back([prev[0]+(c[0]-prev[0])*(k+1)/n,prev[1]+(c[1]-prev[1])*(k+1)/n]))});
  const xs=px.map(p=>p[0]),ys=px.map(p=>p[1]),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys),bw=maxX-minX,bh=maxY-minY,diag=Math.hypot(bw,bh);
  if(diag>=24&&gap(first,last)<diag*.25&&Math.min(bw,bh)>diag*.15){
    const cx=(minX+maxX)/2,cy=(minY+maxY)/2,rx=bw/2,ry=bh/2;
    const ellipse=mean(px.map(([x,y])=>Math.abs(Math.hypot((x-cx)/rx,(y-cy)/ry)-1))),rect=mean(px.map(([x,y])=>Math.min(x-minX,maxX-x,y-minY,maxY-y)))/Math.min(rx,ry);
    if(rect<ellipse&&rect<.12)return dense([[minX,minY],[maxX,minY],[maxX,maxY],[minX,maxY],[minX,minY]]);
    if(ellipse<.2){const a=Math.atan2((first[1]-cy)/ry,(first[0]-cx)/rx),n=Math.max(24,Math.ceil(Math.PI*(rx+ry)/3));return Array.from({length:n+1},(_,i)=>back([cx+rx*Math.cos(a+2*Math.PI*i/n),cy+ry*Math.sin(a+2*Math.PI*i/n)]))}
  }
  let tip=0;px.forEach((p,i)=>{if(gap(p,first)>gap(px[tip],first))tip=i});
  const shaft=gap(px[tip],first),head=px.slice(tip),travel=head.slice(1).reduce((sum,p,i)=>sum+gap(p,head[i]),0);
  if(shaft>=24&&travel>Math.max(10,shaft*.08)&&travel<shaft*.9){
    const t=px[tip],angle=Math.atan2(t[1]-first[1],t[0]-first[0]),size=Math.min(shaft*.35,Math.max(8,...head.map(p=>gap(p,t)))),barb=turn=>[t[0]-size*Math.cos(angle+turn),t[1]-size*Math.sin(angle+turn)];
    return dense([first,t,barb(Math.PI/6),t,barb(-Math.PI/6)]);
  }
  return gap(first,last)>=12?[points[0],points.at(-1)]:null;
}
