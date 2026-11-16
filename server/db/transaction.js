export async function inTransaction(pool,work,{readOnly=false}={}){
  const c=await pool.connect();
  try{await c.query(readOnly?'BEGIN READ ONLY':'BEGIN');const result=await work(c);await c.query('COMMIT');return result}
  catch(error){await c.query('ROLLBACK').catch(()=>{});throw error}finally{c.release()}
}

