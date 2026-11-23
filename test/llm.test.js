import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {callLlm,describeError,presetFingerprint} from '../server/llm/client.js';

test('structured requests use preset schema and reject refusals and incomplete outputs',async()=>{
 let received,mode='complete';
 const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;received=JSON.parse(body);res.setHeader('content-type','application/json');const part=mode==='refusal'?{type:'refusal',refusal:'refused'}:{type:'output_text',text:JSON.stringify({keywords:['attention'],short_summary:'요약',summary:'상세'}),annotations:[]};res.end(JSON.stringify({id:'resp_test',object:'response',status:mode==='incomplete'?'incomplete':'completed',incomplete_details:mode==='incomplete'?{reason:'max_output_tokens'}:null,output:[{type:'message',role:'assistant',status:'completed',content:[part]}]}))});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const previous={key:process.env.OPENAI_API_KEY,url:process.env.OPENAI_BASE_URL};process.env.OPENAI_API_KEY='test';process.env.OPENAI_BASE_URL=`http://127.0.0.1:${server.address().port}/v1`;
 try{await assert.rejects(callLlm({preset:'paper-summary',input:[{role:'user',content:[{type:'input_image',image_url:'data:image/jpeg;base64,AA=='}]}],maxOutputTokens:200}),/not allowed/);const result=await callLlm({preset:'paper-summary',input:'본문',maxOutputTokens:200});assert.deepEqual(result.keywords,['attention']);assert.equal(received.text.format.type,'json_schema');assert.equal(received.text.format.strict,true);assert.deepEqual(Object.keys(received.text.format.schema.properties),['paper_type','keywords','short_summary','sections']);assert.match(presetFingerprint('paper-summary'),/^[a-f0-9]{16}$/);mode='refusal';await assert.rejects(callLlm({preset:'paper-summary',input:'본문',maxOutputTokens:200}),/refused/);mode='incomplete';await assert.rejects(callLlm({preset:'paper-summary',input:'본문',maxOutputTokens:200}),/incomplete/)}finally{if(previous.key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous.key;if(previous.url===undefined)delete process.env.OPENAI_BASE_URL;else process.env.OPENAI_BASE_URL=previous.url;await new Promise(r=>server.close(r))}
});

test('requests replace lone surrogates left by truncation so the API body stays valid Unicode',async()=>{
 let received;
 const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;received=JSON.parse(body);res.setHeader('content-type','application/json');res.end(JSON.stringify({id:'resp_test',object:'response',status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'답변',annotations:[]}]}]}))});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const previous={key:process.env.OPENAI_API_KEY,url:process.env.OPENAI_BASE_URL};process.env.OPENAI_API_KEY='test';process.env.OPENAI_BASE_URL=`http://127.0.0.1:${server.address().port}/v1`;
 try{
  const cut='𝑡 time'.slice(0,1);assert.equal(cut.isWellFormed(),false);
  await callLlm({preset:'ask',input:`앞${cut}`,maxOutputTokens:200});assert.equal(received.input,'앞�');
  await callLlm({preset:'image-explanation',input:[{role:'user',content:[{type:'input_text',text:cut},{type:'input_image',image_url:'data:image/jpeg;base64,AA==',detail:'auto'}]}],maxOutputTokens:200});assert.equal(received.input[0].content[0].text,'�');assert.equal(received.input[0].content[1].image_url,'data:image/jpeg;base64,AA==');
 }finally{if(previous.key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous.key;if(previous.url===undefined)delete process.env.OPENAI_BASE_URL;else process.env.OPENAI_BASE_URL=previous.url;await new Promise(r=>server.close(r))}
});

test('error descriptions keep status and message but mask API keys',()=>{
 const error=Object.assign(new Error('401 Incorrect API key provided: sk-proj-abc123****wxyz.'),{name:'AuthenticationError',status:401});
 assert.equal(describeError(error),'AuthenticationError 401 401 Incorrect API key provided: sk-***');
});

test('structured responses parse only the final message and failures log the output shape',async()=>{
 let output;const message=(text,phase)=>({type:'message',role:'assistant',status:'completed',...(phase?{phase}:{}),content:[{type:'output_text',text,annotations:[]}]});const summary=s=>JSON.stringify({keywords:[],short_summary:s,summary:s});
 const server=createServer(async(req,res)=>{for await(const chunk of req){}res.setHeader('content-type','application/json');res.end(JSON.stringify({id:'resp_test',object:'response',status:'completed',output}))});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const previous={key:process.env.OPENAI_API_KEY,url:process.env.OPENAI_BASE_URL};process.env.OPENAI_API_KEY='test';process.env.OPENAI_BASE_URL=`http://127.0.0.1:${server.address().port}/v1`;
 const call=()=>callLlm({preset:'paper-summary',input:'본문',maxOutputTokens:200});
 try{
  output=[message(summary('중간'),'commentary'),message(summary('최종'),'final_answer')];assert.equal((await call()).summary,'최종');
  output=[message(summary('첫 번째')),message(summary('두 번째'))];assert.equal((await call()).summary,'두 번째');
  output=[{type:'reasoning',summary:[]},message(summary('본문')+'추가','final_answer')];await assert.rejects(call(),/not JSON.*output=\[reasoning, message:final_answer:\d+\]/);
 }finally{if(previous.key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous.key;if(previous.url===undefined)delete process.env.OPENAI_BASE_URL;else process.env.OPENAI_BASE_URL=previous.url;await new Promise(r=>server.close(r))}
});

test('only folder background submissions request the eight hour Standard window and retrieval parses final output',async()=>{
 const {submitFolderBackground,retrieveFolderBackground,readLlmResponse}=await import('../server/llm/client.js');
 const requests=[];
 const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;requests.push({method:req.method,url:req.url,body:body&&JSON.parse(body)});res.setHeader('content-type','application/json');res.end(JSON.stringify(req.method==='POST'?{id:'resp_bg',status:'queued'}:{id:'resp_bg',status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"results":[]}'}]}]}))});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const before={OPENAI_API_KEY:process.env.OPENAI_API_KEY,OPENAI_BASE_URL:process.env.OPENAI_BASE_URL};
 Object.assign(process.env,{OPENAI_API_KEY:'test',OPENAI_BASE_URL:`http://127.0.0.1:${server.address().port}/v1`});
 try{
  assert.equal((await submitFolderBackground({input:'논문',format:{type:'json_object'},maxOutputTokens:100})).id,'resp_bg');
  assert.equal(requests[0].body.background,true);assert.deepEqual(requests[0].body.background_options,{completion_window:'8h'});assert.equal(requests[0].body.service_tier,'default');assert.equal(requests[0].body.store,false);
  assert.deepEqual(readLlmResponse(await retrieveFolderBackground('resp_bg'),true),{results:[]});assert.equal(requests[1].method,'GET');assert.equal(requests[1].url,'/v1/responses/resp_bg');
 }finally{for(const [k,v] of Object.entries(before))if(v===undefined)delete process.env[k];else process.env[k]=v;await new Promise(r=>server.close(r))}
});
