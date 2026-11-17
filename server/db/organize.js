// 운영자용 폴더 자동 제안 명령. 하루 한 번 서버가 도는 작업을 바로 실행한다(planning/auto-organize.md).
//   node server/db/organize.js [--redo none,pending,dismissed|all] [--user 이메일] [--dry-run]
// 옵션이 없으면 제안 기록이 없는 미분류 논문만 서버 키로 보낸다. 폴더에 들어간 논문은 어떤 옵션에서도 보내지 않는다.
//   --redo     기록이 있는 논문도 다시 보낸다. none: 맞는 폴더 없음, pending: 받지도 거절하지도 않은 제안, dismissed: 거절, all: 셋 모두
//   --user     그 계정만 처리한다(이메일 해시로 찾음)
//   --dry-run  모델을 부르지 않고 보낼 편수만 출력한다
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
