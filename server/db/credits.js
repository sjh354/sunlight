import '../env.js';
import pg from 'pg';
import {emailHash} from './ai-access.js';

const [command,email,amount]=process.argv.slice(2);
if(!['show','grant'].includes(command)||!email||(command==='grant'&&!/^-?\d+$/.test(amount||''))){console.error('사용법: credits.js show <이메일> | grant <이메일> <크레딧>');process.exit(2);}
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
try{
  await db.connect();
  const users=(await db.query('SELECT id FROM users WHERE email_hash=$1',[emailHash(email)])).rows;
  if(users.length!==1)throw Error(users.length?'같은 이메일의 계정이 여러 개입니다.':'계정을 찾지 못했습니다. 이 이메일로 한 번 로그인했는지 확인해 주세요.');
  const userId=users[0].id;
  if(command==='grant'){
    await db.query('BEGIN');
    const balance=(await db.query('INSERT INTO user_ai_settings(user_id,credit_balance) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET credit_balance=user_ai_settings.credit_balance+EXCLUDED.credit_balance,updated_at=now() RETURNING credit_balance',[userId,Number(amount)])).rows[0].credit_balance;
    await db.query("INSERT INTO credit_ledger(user_id,delta,kind,balance_after) VALUES($1,$2,$3,$4)",[userId,Number(amount),Number(amount)>=0?'grant':'adjust',balance]);
    await db.query('COMMIT');
  }
  const balance=(await db.query('SELECT credit_balance FROM user_ai_settings WHERE user_id=$1',[userId])).rows[0]?.credit_balance??0;
  console.log(`잔여 크레딧: ${balance}`);
}catch(error){await db.query('ROLLBACK').catch(()=>{});console.error(error.message);process.exitCode=1;}
finally{await db.end().catch(()=>{});}
