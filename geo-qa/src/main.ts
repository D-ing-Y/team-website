import { Vault } from './vault.js';
import { required, timeoutMs } from './config.js';
import { askOfficial } from './official/index.js';
import { workerClient } from './worker-client.js';
import { isWeb } from './types.js';

const workers = workerClient(required('WORKER_TOKEN'), {
  doubao: process.env.DOUBAO_WORKER_URL,
  yuanbao: process.env.YUANBAO_WORKER_URL,
  qwen: process.env.QWEN_WORKER_URL,
});
function siteOptions() {
  const secret = required('VAULT_SECRET');
  return { workers, origin: required('SITE_ORIGIN'), secret, vault: new Vault(required('VAULT_DIR'), secret) };
}

const timeout = timeoutMs();
const app = process.env.GEO_MANAGED === 'true'
  ? await (await import('./managed.js')).managedApi(siteOptions(), timeout)
  : await (await import('./api.js')).createApi(required('API_TOKEN'), {
    ask: (platform, question, signal) => isWeb(platform)
      ? workers.ask(platform, question, signal)
      : askOfficial(platform, question, signal),
    ready: workers.ready,
    timeoutMs: timeout,
  }, process.env.SITE_ORIGIN ? siteOptions() : undefined);
app.enableShutdownHooks();
await app.listen(3000, '0.0.0.0');
