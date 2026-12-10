import {createHash,randomUUID} from 'node:crypto';
import {emailHash} from './ai-access.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
export function pgSessions(pool){
 return {
  get:async id=>(await pool.query('SELECT profile FROM sessions WHERE id_hash=$1 AND expires_at>now()',[hash(id)])).rows[0]?.profile||null,
  create:async(id,user,expires)=>{
   await pool.query('DELETE FROM sessions WHERE expires_at<now()');
   await pool.query('INSERT INTO sessions(id_hash,user_sub_hash,profile,expires_at) VALUES($1,$2,$3,to_timestamp($4/1000.0))',[hash(id),hash(user.sub),user,expires]);
  },
  delete:async id=>{if(id)await pool.query('DELETE FROM sessions WHERE id_hash=$1',[hash(id)])},
  login:async user=>{await pool.query('INSERT INTO users(id,google_sub_hash,email_hash,last_login_at) VALUES($1,$2,$3,now()) ON CONFLICT (google_sub_hash) DO UPDATE SET email_hash=COALESCE(EXCLUDED.email_hash,users.email_hash),last_login_at=now()',[randomUUID(),hash(user.sub),user.email?emailHash(user.email):null])}
 };
}
