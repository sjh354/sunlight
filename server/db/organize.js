import '../env.js';
import {parseArgs} from 'node:util';
import pg from 'pg';
import {emailHash} from './ai-access.js';
import {REDO,runFolderSuggestions} from './folder-suggestions.js';

const usage='사용법: organize.js [--redo none,pending,dismissed|all] [--user 이메일] [--dry-run]';
let options;
try{options=parseArgs({options:{redo:{type:'string'},user:{type:'string'},'dry-run':{type:'boolean'}}}).values}catch{console.error(usage);process.exit(2)}
const redo=options.redo===undefined?[]:options.redo==='all'?REDO:options.redo.split(',').map(x=>x.trim());
if(redo.some(x=>!REDO.includes(x))||options.user===''){console.error(usage);process.exit(2);}
const dryRun=Boolean(options['dry-run']);
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
if(!dryRun&&(process.env.SUNLIGHT_AI==='false'||!process.env.OPENAI_API_KEY)){console.error('서버 AI가 꺼져 있어 폴더 제안을 만들 수 없습니다.');process.exit(1);}
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
try{
  let userId=null;
  if(options.user){
    const users=(await pool.query('SELECT id FROM users WHERE email_hash=$1',[emailHash(options.user)])).rows;
    if(users.length!==1)throw Error(users.length?'같은 이메일의 계정이 여러 개입니다.':'계정을 찾지 못했습니다.');
    userId=users[0].id;
  }
  const result=await runFolderSuggestions(pool,{redo,userId,dryRun});
  if(dryRun)console.log(`보낼 논문: 사용자 ${result.users}명, ${result.papers}편${result.perUser.length>1?` (계정별 ${result.perUser.join(', ')}편)`:''}. 모델은 부르지 않았습니다.`);
  else console.log(`사용자 ${result.users}명의 논문 ${result.papers}편에 폴더 제안을 저장했습니다.`);
}catch(error){console.error(error.message);process.exitCode=1}
finally{await pool.end().catch(()=>{})}
