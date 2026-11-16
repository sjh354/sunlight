import {createHash,randomUUID} from 'node:crypto';
import {emailHash} from './ai-access.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
// PostgreSQL 로그인 세션. 쿠키 값은 해시로만 저장하고, 이메일·이름은 세션이 유지되는 동안(최대 7일)만 둔다.
export function pgSessions(pool){
 return {
  get:async id=>(await pool.query('SELECT profile FROM sessions WHERE id_hash=$1 AND expires_at>now()',[hash(id)])).rows[0]?.profile||null,
  create:async(id,user,expires)=>{
   await pool.query('DELETE FROM sessions WHERE expires_at<now()');
   await pool.query('INSERT INTO sessions(id_hash,user_sub_hash,profile,expires_at) VALUES($1,$2,$3,to_timestamp($4/1000.0))',[hash(id),hash(user.sub),user,expires]);
  },
  delete:async id=>{if(id)await pool.query('DELETE FROM sessions WHERE id_hash=$1',[hash(id)])},
  // 로그인할 때 계정 행을 만들거나 마지막 로그인 시각을 갱신한다. 허용 목록에서 빠진 계정을 지울 기준이 된다.
  login:async user=>{await pool.query('INSERT INTO users(id,google_sub_hash,email_hash,last_login_at) VALUES($1,$2,$3,now()) ON CONFLICT (google_sub_hash) DO UPDATE SET email_hash=COALESCE(EXCLUDED.email_hash,users.email_hash),last_login_at=now()',[randomUUID(),hash(user.sub),user.email?emailHash(user.email):null])}
 };
}
