import 'dotenv/config';
import {createPostgresApp} from './db/app.js';
import {startEnrichment,startIdentityChecks} from './db/enrichment.js';
import {startMetadataCollection} from './db/work-metadata.js';
import {startSourceCollection} from './db/work-sources.js';
import {startDataRetention} from './db/account-data.js';
import {resolve} from 'node:path';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const port=Number(process.env.PORT)||3001;
const dataRoot=process.env.DATA_ROOT;
const {app,pool,forgetUser}=createPostgresApp({dataRoot});
await pool.query('SELECT 1 FROM users LIMIT 1');
startEnrichment(pool);
startIdentityChecks(pool);
// SUNLIGHT_METADATA=false turns off OpenAlex metadata collection (for example in development).
if(process.env.SUNLIGHT_METADATA!=='false')startMetadataCollection(pool);
// 업로드 논문 중 arXiv ID가 확인된 논문의 LaTeX 원문을 채운다.
startSourceCollection(pool);
// 휴지통 30일, 허용 목록에서 빠진 계정 90일 보관 기한이 지나면 지운다.
startDataRetention(pool,dataRoot?resolve(dataRoot):resolve('.data'),{onDeleted:forgetUser});
app.listen(port,process.env.HOST||'127.0.0.1',()=>console.log(`API: http://127.0.0.1:${port}`));
