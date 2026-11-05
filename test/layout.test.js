import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { protectText,restoreText,shouldTranslate } from '../shared/layout.js';

function samplePdf(){let text='BT /F1 12 Tf 72 700 Td (A test paper about science.) Tj ET';let objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${text.length} >>\nstream\n${text}\nendstream`];let pdf='%PDF-1.4\n',offsets=[];objects.forEach((v,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${v}\nendobj\n`});let start=Buffer.byteLength(pdf);pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(x=>`${String(x).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;return new Blob([pdf],{type:'application/pdf'})}

test('mathematics and citation placeholders must survive a translation',()=>{
 const {text,values}=protectText('See [12, 14] at 3.14% and $x^2$ in the study.');
 assert.equal(restoreText(`번역 ${text}`,values),'번역 See [12, 14] at 3.14% and $x^2$ in the study.');
 assert.throws(()=>restoreText(text.replace('⟦P0⟧',''),values));
 assert.throws(()=>restoreText(text+' ⟦P0⟧',values));
 assert.equal(shouldTranslate('E = mc²'),false);
 assert.equal(shouldTranslate('The research method improves accuracy.'),true);
});

test('page layout translation is batched, protected, cached and never uses a real API',async()=>{
 let requests=0,dropToken=false,lastInput=[];const mock=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;requests++;const parsed=JSON.parse(body),input=JSON.parse(parsed.input);assert.equal(parsed.store,false);assert.equal(parsed.model,'gpt-6-luna');lastInput=input.segments;const segments=input.segments.map(s=>({id:s.id,text:'번역 '+(dropToken?s.text.replace(/⟦P0⟧/,''):s.text)}));res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'resp_test',object:'response',status:'completed',output:[{id:'msg_test',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify({segments}),annotations:[]}]}]}))});
 await new Promise(r=>mock.listen(0,'127.0.0.1',r));const dir=mkdtempSync(join(tmpdir(),'sunlight-layout-')),port=35000+Math.floor(Math.random()*20000),url=`http://127.0.0.1:${port}`;
 const child=spawn(process.execPath,[resolve('test-support/library-server.js')],{cwd:dir,env:{...process.env,PORT:String(port),OPENAI_API_KEY:'mock-only',SUNLIGHT_AI:'1',SUNLIGHT_DEMO:'0',OPENAI_MODEL:'gpt-6-luna',OPENAI_BASE_URL:`http://127.0.0.1:${mock.address().port}/v1`},stdio:'ignore'});
 try{let ready=false;for(let i=0;i<80;i++){try{if((await fetch(url+'/api/config')).ok){ready=true;break}}catch{}await delay(50)}assert.equal(ready,true);const form=new FormData();form.append('file',samplePdf(),'sample.pdf');const paper=await(await fetch(url+'/api/papers',{method:'POST',body:form})).json();const segments=[{id:'s0',text:'The model reaches 93.5% accuracy [7].'},{id:'s1',text:'E = mc²'},{id:'s2',text:'The method improves performance.'},{id:'s3',text:'The method improves performance.'}];const post=(page,items=segments)=>fetch(`${url}/api/papers/${paper.id}/layout-translation`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({page,segments:items})});
 const [a,b]=await Promise.all([post(1),post(1)]);assert.equal(a.status,200);assert.equal(b.status,200);const result=await a.json();assert.equal(result.demo,false);assert.equal(result.translations[0].text,'번역 The model reaches 93.5% accuracy [7].');assert.equal(result.translations[1].text,'E = mc²');assert.equal(result.translations[3].text,'번역 The method improves performance.');assert.equal(lastInput.length,2);assert.equal(requests,1);assert.equal((await(await post(1)).json()).cached,true);assert.equal(requests,1);
 dropToken=true;assert.equal((await post(2)).status,502);assert.equal(requests,2);dropToken=false;assert.equal((await post(2)).status,200);assert.equal(requests,3);assert.equal((await post(0)).status,400);assert.equal((await post(3,[segments[0],segments[0]])).status,400);assert.equal(requests,3);
 }finally{if(child.exitCode===null){child.kill();await new Promise(r=>child.once('exit',r))}await new Promise(r=>mock.close(r));rmSync(dir,{recursive:true,force:true})}
});
