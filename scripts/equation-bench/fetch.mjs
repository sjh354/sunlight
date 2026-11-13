// papers.txt의 arXiv 논문 PDF와 LaTeX 원문을 작업 폴더에 받는다. 원문은 서비스와 같은 latexSource로 받는다.
// 사용: node scripts/equation-bench/fetch.mjs [작업 폴더(기본 .data/equation-bench)]
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {latexSource} from '../../server/metadata.js';
import {ids,workDir} from './lib.mjs';

const dir=path.join(workDir(process.argv[2]),'papers');fs.mkdirSync(dir,{recursive:true});
for(const id of ids()){
  const pdf=path.join(dir,`${id}.pdf`),tex=path.join(dir,`${id}.tex`);
  if(fs.existsSync(pdf)&&fs.existsSync(tex)){console.log('있음',id);continue}
  // arXiv 요청 사이는 3초 이상 띄운다.
  fs.writeFileSync(tex,await latexSource(id));await delay(3000);
  const response=await fetch(`https://arxiv.org/pdf/${id}`);const bytes=Buffer.from(await response.arrayBuffer());await delay(3000);
  if(!response.ok||bytes.subarray(0,5).toString()!=='%PDF-')throw Error(`PDF를 받지 못함: ${id} (HTTP ${response.status})`);
  fs.writeFileSync(pdf,bytes);console.log('받음',id);
}
