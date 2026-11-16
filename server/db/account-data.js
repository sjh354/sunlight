import {rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {lockCatalog} from './catalog.js';
import {emailHash} from './ai-access.js';

// 데이터 보관 정책(planning/policy/account-and-data.md):
// - 휴지통 항목은 30일 뒤 자동으로 영구 삭제한다.
// - 영구 삭제한 업로드·웹 캡처 판본을 다른 서재가 쓰지 않으면 판본(추출 텍스트·공용 AI 결과)과 서버 파일도 지운다. arXiv 판본은 공용이라 남긴다.
// - 계정 삭제는 서재 전부와 개인 데이터, 세션을 지운다. 허용 목록에서 빠지고 90일 동안 로그인하지 않은 계정도 같은 방식으로 지운다.
export const TRASH_DAYS=30,REMOVED_ACCOUNT_DAYS=90;

// 호출한 쪽의 트랜잭션 안에서 서재 항목을 지우고, 더는 쓰이지 않는 비공용 판본을 정리한다. 지울 파일 이름을 돌려준다.
async function purgeRows(c,userId,where,params=[]){
  const rows=(await c.query(`SELECT i.id,i.version_id,v.work_id,v.origin,v.filename FROM library_items i LEFT JOIN versions v ON v.id=i.version_id WHERE i.user_id=$1 AND ${where} FOR UPDATE OF i`,[userId,...params])).rows;
  if(!rows.length)return {count:0,files:[]};
  await c.query('DELETE FROM library_items WHERE id=ANY($1::uuid[])',[rows.map(r=>r.id)]);
  return {count:rows.length,files:await dropUnusedVersions(c,rows)};
}

// 서재 항목이 더는 가리키지 않는 업로드·웹 캡처 판본을 지우고, 지울 파일 이름을 돌려준다. 호출한 쪽의 트랜잭션 안에서 쓴다.
// rows: {version_id,work_id,origin,filename}. 웹 캡처를 새 캡처로 바꿀 때도 예전 판본에 같은 규칙을 쓴다.
export async function dropUnusedVersions(c,rows){
  const files=new Set();
  for(const r of rows){
    if(!r.version_id||r.origin==='arxiv')continue;
    if((await c.query('SELECT 1 FROM library_items WHERE version_id=$1 LIMIT 1',[r.version_id])).rowCount)continue;
    await c.query('DELETE FROM shared_summaries WHERE version_id=$1',[r.version_id]);
    await c.query('DELETE FROM shared_translations WHERE version_id=$1',[r.version_id]);
    await c.query('DELETE FROM versions WHERE id=$1',[r.version_id]);
    // 판본이 하나도 남지 않은 논문의 식별 확인 작업에는 PDF에서 읽은 제목이 있으므로 함께 지운다.
    if(!(await c.query('SELECT 1 FROM versions WHERE work_id=$1 LIMIT 1',[r.work_id])).rowCount){
      await c.query('DELETE FROM identity_jobs WHERE work_id=$1',[r.work_id]);
      if(r.origin==='web')await c.query('DELETE FROM works WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM library_items WHERE work_id=$1)',[r.work_id]);
    }
    files.add(r.filename);
  }
  return [...files];
}

// 커밋한 뒤, 같은 파일을 쓰는 판본이 정말 없을 때만 지운다. 업로드·웹 캡처도 같은 잠금 안에서 파일을 쓰므로 동시에 올린 파일을 지우지 않는다.
export async function removeFiles(pool,root,files){
  if(!root)return;
  for(const filename of files){
    if(!/^[0-9a-f]{64}\.pdf$/.test(filename||''))continue;
    const c=await pool.connect();
    try{await c.query('BEGIN');await lockCatalog(c);
      if(!(await c.query('SELECT 1 FROM versions WHERE filename=$1 LIMIT 1',[filename])).rowCount)rmSync(resolve(root,'shared',filename),{force:true});
      await c.query('COMMIT')}
    catch(error){await c.query('ROLLBACK').catch(()=>{});console.error('pdf file cleanup failed:',error.code||error.name)}
    finally{c.release()}
  }
}

async function inTransaction(pool,work){
  const c=await pool.connect();
  try{await c.query('BEGIN');const result=await work(c);await c.query('COMMIT');return result}
  catch(error){await c.query('ROLLBACK').catch(()=>{});throw error}finally{c.release()}
}

// 휴지통에 있는 항목 하나를 영구 삭제한다. 없으면 0.
export async function purgeTrashedItem(pool,root,userId,itemId){
  const result=await inTransaction(pool,c=>purgeRows(c,userId,'i.id=$2 AND i.deleted_at IS NOT NULL',[itemId]));
  await removeFiles(pool,root,result.files);return result.count;
}

// 계정과 모든 개인 데이터를 지운다. 지운 계정의 Google 식별자 해시를 돌려준다(앱의 계정 캐시를 비우는 데 쓴다).
export async function deleteAccount(pool,root,userId){
  const result=await inTransaction(pool,async c=>{
    const user=(await c.query('SELECT google_sub_hash FROM users WHERE id=$1 FOR UPDATE',[userId])).rows[0];
    if(!user)return null;
    const purged=await purgeRows(c,userId,'true');
    await c.query('DELETE FROM folders WHERE user_id=$1',[userId]);
    await c.query('DELETE FROM sessions WHERE user_sub_hash=$1',[user.google_sub_hash]);
    await c.query('DELETE FROM users WHERE id=$1',[userId]);
    return {subHash:user.google_sub_hash,files:purged.files};
  });
  if(!result)return null;
  await removeFiles(pool,root,result.files);return result.subHash;
}

export async function purgeExpiredTrash(pool,root,days=TRASH_DAYS){
  const users=(await pool.query(`SELECT DISTINCT user_id FROM library_items WHERE deleted_at < now() - make_interval(days => $1)`,[days])).rows;
  let count=0;
  for(const {user_id} of users){
    const result=await inTransaction(pool,c=>purgeRows(c,user_id,'i.deleted_at < now() - make_interval(days => $2)',[days]));
    await removeFiles(pool,root,result.files);count+=result.count;
  }
  return count;
}

// 허용 목록(ALLOWED_EMAILS)이 있을 때만 동작한다. 목록에 없고 90일 동안 로그인하지 않은 계정을 지운다.
// 이메일 해시나 로그인 기록이 없는 계정(이 기능 배포 뒤 로그인하지 않은 계정)은 판단할 수 없어 남긴다.
export async function deleteRemovedAccounts(pool,root,{allowedEmails=process.env.ALLOWED_EMAILS,adminEmails=process.env.ADMIN_EMAILS,days=REMOVED_ACCOUNT_DAYS,onDeleted}={}){
  const list=value=>String(value||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
  const allowed=list(allowedEmails);if(!allowed.length)return 0;
  const hashes=[...allowed,...list(adminEmails)].map(emailHash);
  const users=(await pool.query(`SELECT id FROM users WHERE email_hash IS NOT NULL AND NOT (email_hash=ANY($1)) AND last_login_at < now() - make_interval(days => $2)`,[hashes,days])).rows;
  for(const {id} of users){const subHash=await deleteAccount(pool,root,id);if(subHash)onDeleted?.(subHash)}
  return users.length;
}

// 서버가 켜져 있는 동안 6시간마다 보관 기한이 지난 데이터를 지운다.
export function startDataRetention(pool,root,{onDeleted}={}){
  const run=async()=>{
    try{const trash=await purgeExpiredTrash(pool,root),accounts=await deleteRemovedAccounts(pool,root,{onDeleted});if(trash||accounts)console.log(`data retention: ${trash} trashed items, ${accounts} removed accounts deleted`)}
    catch(error){console.error('data retention failed:',error.code||error.name)}
  };
  const first=setTimeout(run,60000),timer=setInterval(run,6*3600000);first.unref?.();timer.unref?.();
  return ()=>{clearTimeout(first);clearInterval(timer)};
}
