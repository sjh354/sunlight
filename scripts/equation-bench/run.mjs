// 수정 전(기준 Git 판본)과 지금(작업 트리)의 수식 영역을 논문마다 계산해 비교한다.
// 사용: node scripts/equation-bench/run.mjs [작업 폴더] [--base=main] [--only=2611.10866v1,…]
// 결과: 작업 폴더의 report.json과 화면 요약. 기준 판본 결과는 커밋별로 results/에 저장해 다시 쓴다.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {analyzePaper,englishWords,ids,inside,loadVersion,root,workDir} from './lib.mjs';

const args=process.argv.slice(2),option=name=>args.find(a=>a.startsWith(`--${name}=`))?.split('=')[1];
const dir=workDir(args.find(a=>!a.startsWith('--'))),baseRef=option('base')||'main',only=option('only')?.split(',');
const baseHash=execFileSync('git',['rev-parse','--short',baseRef],{cwd:root,encoding:'utf8'}).trim();
const [base,now]=[await loadVersion(baseRef,dir),await loadVersion(null,dir)];
fs.mkdirSync(path.join(dir,'results'),{recursive:true});

const report={base:{ref:baseRef,commit:baseHash},papers:[]};
for(const id of ids().filter(id=>!only||only.includes(id))){
  const pdf=path.join(dir,'papers',`${id}.pdf`),tex=path.join(dir,'papers',`${id}.tex`);
  if(!fs.existsSync(pdf)||!fs.existsSync(tex)){console.log(`없음: ${id} (fetch.mjs를 먼저 실행)`);continue}
  const cache=path.join(dir,'results',`${id}.${baseHash}.json`);
  const before=fs.existsSync(cache)?JSON.parse(fs.readFileSync(cache,'utf8')):await analyzePaper(base,pdf,tex);fs.writeFileSync(cache,JSON.stringify(before));
  const after=await analyzePaper(now,pdf,tex);
  const paper={id,regions:{base:0,now:0},markers:0,covered:{base:0,now:0},intrusions:{base:0,now:[]},missed:[],added:[],dropped:[],pages:[]};
  after.pages.forEach(({regions,lines},i)=>{
    const old=before.pages[i].regions,page=i+1;paper.pages.push({base:old,now:regions});paper.regions.base+=old.length;paper.regions.now+=regions.length;
    // 식 번호: 오른쪽 끝 "(n)" 줄 가운데 원문 번호와 맞는 것(원문이 번호를 세지 않는 문서면 모두).
    for(const l of lines.filter(l=>l.number&&(!after.numbers||after.numbers.includes(l.number.slice(1,-1))))){
      paper.markers++;if(old.some(r=>inside(r,l)))paper.covered.base++;
      if(regions.some(r=>inside(r,l)))paper.covered.now++;else paper.missed.push({page,number:l.number,line:l});
    }
    for(const l of lines){
      const words=englishWords(l.text).length,inOld=old.some(r=>inside(r,l)),inNow=regions.some(r=>inside(r,l)),item={page,text:l.text.slice(0,100),words,line:l};
      // 문장 줄 포함: 식 번호 없는 줄에 영어 낱말이 3개 이상(수식 안의 영어 구절도 여기에 걸리므로 눈으로 확인한다).
      if(!l.number&&words>=3){if(inOld)paper.intrusions.base++;if(inNow)paper.intrusions.now.push(item)}
      if(inNow&&!inOld)paper.added.push(item);if(inOld&&!inNow)paper.dropped.push(item);
    }
  });
  report.papers.push(paper);
  console.log(`${id}  영역 ${paper.regions.base}→${paper.regions.now}  식 번호 포함 ${paper.covered.base}→${paper.covered.now}/${paper.markers}  문장 줄 포함 ${paper.intrusions.base}→${paper.intrusions.now.length}`);
}
fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report));
const sum=f=>report.papers.reduce((n,p)=>n+f(p),0);
console.log(`\n합계(기준 ${baseRef} ${baseHash} → 작업 트리)  영역 ${sum(p=>p.regions.base)}→${sum(p=>p.regions.now)}  식 번호 포함 ${sum(p=>p.covered.base)}→${sum(p=>p.covered.now)}/${sum(p=>p.markers)}  문장 줄 포함 ${sum(p=>p.intrusions.base)}→${sum(p=>p.intrusions.now.length)}`);
const list=(title,pick)=>{const rows=report.papers.flatMap(p=>pick(p).map(x=>`  ${p.id} ${x.page}쪽  ${x.number||''}${x.text||''}`));console.log(`\n${title} ${rows.length}건`);for(const r of rows)console.log(r)};
list('[지금 놓친 식 번호]',p=>p.missed);
list('[지금 영역에 든 문장 줄 후보]',p=>p.intrusions.now);
list('[새로 들어온 줄 중 영어 낱말이 있는 줄: 문장 침범인지 확인]',p=>p.added.filter(x=>x.words>0));
list('[빠진 줄 중 영어 낱말이 없는 줄: 수식 누락인지 확인]',p=>p.dropped.filter(x=>x.words===0));
console.log(`\n이미지: node scripts/equation-bench/crops.mjs ${path.relative(root,dir)}`);
