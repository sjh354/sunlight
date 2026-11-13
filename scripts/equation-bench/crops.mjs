// report.json의 확인 대상마다 지면을 잘라 PNG로 그린다. 파랑 점선=기준 판본 영역, 빨강=지금 영역, 초록=해당 글줄.
// 사용: node scripts/equation-bench/crops.mjs [작업 폴더] [--kind=missed,intrusions,added,dropped]
import fs from 'node:fs';
import path from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {pdfjs,workDir} from './lib.mjs';

const args=process.argv.slice(2),dir=workDir(args.find(a=>!a.startsWith('--')));
const kinds=(args.find(a=>a.startsWith('--kind='))?.split('=')[1]||'missed,intrusions,added,dropped').split(',');
const report=JSON.parse(fs.readFileSync(path.join(dir,'report.json'),'utf8')),out=path.join(dir,'crops');
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
// run.mjs 요약과 같은 대상: 새로 들어온 줄은 영어 낱말이 있는 줄, 빠진 줄은 영어 낱말이 없는 줄만.
const pick={missed:p=>p.missed,intrusions:p=>p.intrusions.now,added:p=>p.added.filter(x=>x.words>0),dropped:p=>p.dropped.filter(x=>x.words===0)};
const scale=2;let count=0;
for(const paper of report.papers){
  const items=kinds.flatMap(kind=>pick[kind](paper).map(x=>({...x,kind})));if(!items.length)continue;
  const pdf=await pdfjs.getDocument({data:new Uint8Array(fs.readFileSync(path.join(dir,'papers',`${paper.id}.pdf`))),verbosity:0}).promise;
  for(const [k,x] of items.entries()){
    const page=await pdf.getPage(x.page),viewport=page.getViewport({scale}),full=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height)),ctx=full.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,full.width,full.height);await page.render({canvasContext:ctx,canvas:full,viewport}).promise;
    const rect=(r,color,dash)=>{ctx.setLineDash(dash);ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.strokeRect(r.x*scale,r.y*scale,(r.right-r.x)*scale,(r.bottom-r.y)*scale)};
    const {base,now}=paper.pages[x.page-1];for(const r of base)rect(r,'#0059ff',[6,4]);for(const r of now)rect(r,'#e60000',[]);rect(x.line,'#00b000',[]);
    const top=Math.max(0,(x.line.y-60)*scale),height=Math.min(full.height-top,140*scale),crop=createCanvas(full.width,height);
    crop.getContext('2d').drawImage(full,0,top,full.width,height,0,0,full.width,height);
    fs.writeFileSync(path.join(out,`${x.kind}-${paper.id}-p${x.page}-${k}.png`),crop.toBuffer('image/png'));count++;
  }
}
console.log(`${count}개 이미지: ${path.relative(process.cwd(),out)}`);
