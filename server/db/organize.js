// 운영자용 폴더 자동 제안 명령. 하루 한 번 서버가 도는 작업을 바로 실행한다(planning/auto-organize.md).
//   node server/db/organize.js
// 제안 기록이 없는 미분류 논문만 서버 키로 보낸다. 서버 AI가 꺼져 있으면 실행하지 않는다.
import '../env.js';
import pg from 'pg';
import {runFolderSuggestions} from './folder-suggestions.js';

if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
if(process.env.SUNLIGHT_AI==='false'||!process.env.OPENAI_API_KEY){console.error('서버 AI가 꺼져 있어 폴더 제안을 만들 수 없습니다.');process.exit(1);}
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
try{const {users,papers}=await runFolderSuggestions(pool);console.log(`사용자 ${users}명의 논문 ${papers}편에 폴더 제안을 저장했습니다.`)}
catch(error){console.error(error.message);process.exitCode=1}
finally{await pool.end().catch(()=>{})}
