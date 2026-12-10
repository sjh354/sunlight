import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';

export const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const PDFJS=pathToFileURL(path.join(root,'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href;
export const pdfjs=await import(PDFJS);
export const SCALE=1.5,RATIO=2;

export const workDir=arg=>path.resolve(root,arg||'.data/equation-bench');
export const ids=()=>fs.readFileSync(path.join(root,'scripts/equation-bench/papers.txt'),'utf8').split(/\s+/).filter(Boolean);

const PAGE_LINES=`
export function pageLines(page,viewport,content,mathFonts=null){
  const rows=buildRows(textItems(page,viewport,content,mathFonts)),layout=columns(buildPieces(rows,.9,null),viewport),pieces=buildPieces(rows,1.6,layout.gutter);
  return layout.bands.flatMap(band=>bandRows(pieces,band).map(row=>({x:row.x,y:row.y,right:row.right,bottom:row.bottom,number:equationNumber(row.items,band)?.number||'',text:row.pieces.map(p=>p.text).join(' ')})));
}
`;

export async function loadVersion(ref,dir){
  const read=file=>ref?execFileSync('git',['show',`${ref}:${file}`],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,file),'utf8');
  const out=path.join(dir,'code',ref?ref.replace(/[^\w.-]/g,'_'):'current');fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'pdfFigures.mjs'),read('src/pdfFigures.js').replace("from 'pdfjs-dist'",`from '${PDFJS}'`)+PAGE_LINES);
  fs.writeFileSync(path.join(out,'latex.mjs'),read('server/latex.js'));
  const stamp=`?t=${Date.now()}`;
  return {...await import(pathToFileURL(path.join(out,'pdfFigures.mjs')).href+stamp),...await import(pathToFileURL(path.join(out,'latex.mjs')).href+stamp)};
}

export async function analyzePaper(code,pdfPath,texPath,{pages=null}={}){
  const source=fs.readFileSync(texPath,'utf8'),equations=code.latexEquations(source),known={captions:code.latexCaptions(source),equations};
  const numbers=equations.flatMap(e=>e.numbers),counted=numbers.length>0&&numbers.every(n=>n!=null);
  const pdf=await pdfjs.getDocument({data:new Uint8Array(fs.readFileSync(pdfPath)),fontExtraProperties:true,verbosity:0}).promise;
  const mathFonts=await code.learnMathFonts(pdf),out=[];
  for(let n=1;n<=pdf.numPages;n++){
    if(pages&&!pages.includes(n)){out.push(null);continue}
    const page=await pdf.getPage(n),viewport=page.getViewport({scale:SCALE}),content=await page.getTextContent();
    const surface=createCanvas(Math.ceil(viewport.width*RATIO),Math.ceil(viewport.height*RATIO)),ctx=surface.getContext('2d');
    await page.render({canvasContext:ctx,canvas:surface,viewport:page.getViewport({scale:SCALE*RATIO})}).promise;
    const ink=(x0,y0,x1,y1)=>{const sx=Math.max(0,Math.floor(x0*RATIO)),sy=Math.max(0,Math.floor(y0*RATIO)),w=Math.min(surface.width,Math.ceil(x1*RATIO))-sx,h=Math.min(surface.height,Math.ceil(y1*RATIO))-sy;if(w<=0||h<=0)return null;
      const d=ctx.getImageData(sx,sy,w,h).data;return y=>{const row=Math.floor(y*RATIO)-sy;if(row<0||row>=h)return false;for(let i=row*w*4,end=i+w*4;i<end;i+=4)if(d[i]+d[i+1]+d[i+2]<600)return true;return false}};
    const pt=r=>({...r,x:r.x/SCALE,y:r.y/SCALE,right:r.right/SCALE,bottom:r.bottom/SCALE});
    const regions=(await code.detectFigures(page,viewport,content,ink,{...known,mathFonts})).filter(f=>f.kind==='equation').map(r=>pt({x:r.x,y:r.y,right:r.right,bottom:r.bottom,caption:r.caption}));
    const lines=code.pageLines(page,viewport,content,mathFonts).map(pt);
    out.push({regions,lines});
  }
  return {pages:out,numbers:counted?[...new Set(numbers)]:null};
}

const OPERATOR=/^(?:exp|log|lg|max|min|sup|inf|lim|det|arg|argmin|argmax|sin|cos|tan|sinh|cosh|tanh|diag|var|cov|mod|deg|dim|ker|minimize|maximize|subject)$/i;
export const englishWords=text=>text.split(/\s+/).filter(w=>/^(?:[a-z]{3,}|[A-Z][a-z]{2,})[,.;:)]?$/.test(w)&&!OPERATOR.test(w.replace(/[,.;:)]$/,'')));
export const inside=(r,l)=>{const c=(l.y+l.bottom)/2;return c>=r.y&&c<=r.bottom&&Math.min(r.right,l.right)-Math.max(r.x,l.x)>0};
