import {createLibraryApp} from '../server/library-app.js';
import {resolve} from 'node:path';
createLibraryApp(resolve('.data')).listen(Number(process.env.PORT),'127.0.0.1');
