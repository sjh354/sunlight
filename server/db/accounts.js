// 운영자용 계정 명령. 허용 목록에서 뺀 계정을 90일 보관 기한 전에 바로 지울 때 쓴다.
//   node server/db/accounts.js delete <이메일>
// 이메일은 해시로만 찾는다. 서버의 계정 캐시는 다시 시작할 때 비워지며, 그 전에 같은 계정으로 요청이 와도 세션이 지워져 로그인이 필요하다.
import 'dotenv/config';
import {resolve} from 'node:path';
import pg from 'pg';
import {emailHash} from './ai-access.js';
import {deleteAccount} from './account-data.js';

const [command,email]=process.argv.slice(2);
if(command!=='delete'||!email){console.error('사용법: accounts.js delete <이메일>');process.exit(2);}
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
try{
  const users=(await pool.query('SELECT id FROM users WHERE email_hash=$1',[emailHash(email)])).rows;
  if(users.length!==1)throw Error(users.length?'같은 이메일의 계정이 여러 개입니다.':'계정을 찾지 못했습니다.');
  await deleteAccount(pool,resolve(process.env.DATA_ROOT||'.data'),users[0].id);
  console.log('계정과 개인 데이터를 지웠습니다.');
}catch(error){console.error(error.message);process.exitCode=1;}
finally{await pool.end().catch(()=>{});}
