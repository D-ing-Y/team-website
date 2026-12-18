import { required } from '../config.js';
import { createQuark } from './server.js';

if (process.env.GEO_MANAGED!=='true') throw Error('Managed worker required');
const app=await createQuark(required('WORKER_TOKEN'));
app.enableShutdownHooks();
await app.listen(3100,'0.0.0.0');
