import 'dotenv/config';
import {createApp} from './app.js';
const port=Number(process.env.PORT)||3001;
createApp({dataRoot:process.env.DATA_ROOT}).listen(port,process.env.HOST||'127.0.0.1',()=>console.log(`API: http://127.0.0.1:${port}`));
