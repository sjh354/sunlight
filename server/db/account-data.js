import {withPdfStore} from './pdf-store.js';
import {emailHash} from './ai-access.js';
import {TRASH_DAYS} from '../../shared/trash.js';

export const REMOVED_ACCOUNT_DAYS=90;

async function purgeRows(c,store,userId,where,params=[]){
  const rows=(await c.query(`SELECT i.id,i.version_id,v.work_id,v.origin,v.filename FROM library_items i LEFT JOIN versions v ON v.id=i.version_id WHERE i.user_id=$1 AND ${where} FOR UPDATE OF i`,[userId,...params])).rows;
  if(!rows.length)return 0;
  await c.query('DELETE FROM library_items WHERE id=ANY($1::uuid[])',[rows.map(r=>r.id)]);
  await store.dropUnused(rows);
  return rows.length;
}

export async function purgeTrashedItems(pool,root,userId,itemIds){
  return withPdfStore(pool,root,(c,store)=>purgeRows(c,store,userId,'i.id=ANY($2::uuid[]) AND i.deleted_at IS NOT NULL',[itemIds]));
}

export async function purgeTrashedItem(pool,root,userId,itemId){
  return withPdfStore(pool,root,(c,store)=>purgeRows(c,store,userId,'i.id=$2 AND i.deleted_at IS NOT NULL',[itemId]));
}

export async function deleteAccount(pool,root,userId){
  return withPdfStore(pool,root,async(c,store)=>{
    const user=(await c.query('SELECT google_sub_hash FROM users WHERE id=$1 FOR UPDATE',[userId])).rows[0];
    if(!user)return null;
    await purgeRows(c,store,userId,'true');
    await c.query('DELETE FROM folders WHERE user_id=$1',[userId]);
    await c.query('DELETE FROM sessions WHERE user_sub_hash=$1',[user.google_sub_hash]);
    await c.query('DELETE FROM users WHERE id=$1',[userId]);
    return user.google_sub_hash;
  });
}

export async function purgeExpiredTrash(pool,root,days=TRASH_DAYS){
  const users=(await pool.query(`SELECT DISTINCT user_id FROM library_items WHERE deleted_at < now() - make_interval(days => $1)`,[days])).rows;
  let count=0;
  for(const {user_id} of users){
    count+=await withPdfStore(pool,root,(c,store)=>purgeRows(c,store,user_id,'i.deleted_at < now() - make_interval(days => $2)',[days]));
  }
  return count;
}

export async function deleteRemovedAccounts(pool,root,{allowedEmails=process.env.ALLOWED_EMAILS,adminEmails=process.env.ADMIN_EMAILS,days=REMOVED_ACCOUNT_DAYS,onDeleted}={}){
  const list=value=>String(value||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
  const allowed=list(allowedEmails);if(!allowed.length)return 0;
  const hashes=[...allowed,...list(adminEmails)].map(emailHash);
  const users=(await pool.query(`SELECT id FROM users WHERE email_hash IS NOT NULL AND NOT (email_hash=ANY($1)) AND last_login_at < now() - make_interval(days => $2)`,[hashes,days])).rows;
  for(const {id} of users){const subHash=await deleteAccount(pool,root,id);if(subHash)onDeleted?.(subHash)}
  return users.length;
}

export function startDataRetention(pool,root,{onDeleted}={}){
  const run=async()=>{
    try{const trash=await purgeExpiredTrash(pool,root),accounts=await deleteRemovedAccounts(pool,root,{onDeleted});if(trash||accounts)console.log(`data retention: ${trash} trashed items, ${accounts} removed accounts deleted`)}
    catch(error){console.error('data retention failed:',error.code||error.name)}
  };
  const first=setTimeout(run,60000),timer=setInterval(run,6*3600000);first.unref?.();timer.unref?.();
  return ()=>{clearTimeout(first);clearInterval(timer)};
}
