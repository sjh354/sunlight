// 올가미 선택 계산. 좌표는 모두 페이지 상대 좌표(0~1)다.
const inPolygon=([x,y],poly)=>{let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [xi,yi]=poly[i],[xj,yj]=poly[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)inside=!inside}return inside};

// 점의 절반 이상이 올가미 안에 든 선을 고른다. 올가미 끝은 시작점과 이어진 것으로 본다.
export const pickStrokes=(strokes,poly)=>poly.length<3?[]:strokes.filter(s=>s.points.filter(p=>inPolygon(p,poly)).length*2>=s.points.length).map(s=>s.id);

export function bounds(strokes){
  let x0=1,y0=1,x1=0,y1=0;
  for(const s of strokes)for(const [x,y] of s.points){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y)}
  return {x0,y0,x1,y1};
}

// 옮기기: 고른 선이 페이지 밖으로 나가지 않게 이동량을 줄인다.
export const clampMove=(b,dx,dy)=>[Math.max(-b.x0,Math.min(1-b.x1,dx)),Math.max(-b.y0,Math.min(1-b.y1,dy))];

// 크기 조절: 기준점(ax,ay)을 고정하고 배율 s. 0.1배 이상이고 페이지 안에 들어가는 만큼만 키운다.
export function clampScale(b,ax,ay,s){
  s=Math.max(.1,s);
  for(const [v,a] of [[b.x0,ax],[b.x1,ax],[b.y0,ay],[b.y1,ay]]){const d=v-a;if(d>1e-9)s=Math.min(s,(1-a)/d);else if(d<-1e-9)s=Math.min(s,a/-d)}
  return s;
}

// 옮기기({dx,dy})·크기 조절({ax,ay,s})을 선에 적용한다. 크기를 바꾸면 굵기도 같은 배율로 바꾼다(0.5~40).
export function transformStroke(stroke,{dx=0,dy=0,ax=0,ay=0,s=1}){
  const c=v=>Math.min(1,Math.max(0,v));
  return {...stroke,points:stroke.points.map(([x,y,...rest])=>[c(ax+(x-ax)*s+dx),c(ay+(y-ay)*s+dy),...rest]),width:Math.min(40,Math.max(.5,Math.round((stroke.width||3)*s*100)/100))};
}
export const transformBox=(b,t)=>{const [x0,y0]=transformStroke({points:[[b.x0,b.y0]]},t).points[0],[x1,y1]=transformStroke({points:[[b.x1,b.y1]]},t).points[0];return {x0,y0,x1,y1}};
