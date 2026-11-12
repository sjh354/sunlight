import 'dotenv/config';
import {createPostgresApp} from './db/app.js';
import {startEnrichment,startIdentityChecks} from './db/enrichment.js';
import {startMetadataCollection} from './db/work-metadata.js';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const port=Number(process.env.PORT)||3001;
const {app,pool}=createPostgresApp({dataRoot:process.env.DATA_ROOT});
await pool.query('SELECT 1 FROM users LIMIT 1');
startEnrichment(pool);
startIdentityChecks(pool);
// SUNLIGHT_METADATA=false turns off OpenAlex metadata collection (for example in development).
if(process.env.SUNLIGHT_METADATA!=='false')startMetadataCollection(pool);
app.listen(port,process.env.HOST||'127.0.0.1',()=>console.log(`API: http://127.0.0.1:${port}`));
