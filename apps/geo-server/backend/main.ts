import { Vault } from './vault.js';
import { required, timeoutMs } from '../../../packages/shared/config.js';
import { askOfficial } from './official/index.js';
import { workerClient, windowsPilot } from './worker-client.js';
import { isWeb } from '../../../packages/contracts/types.js';

// Only the managed cloud deployment accepts the dedicated Windows device.
const deviceDigest = process.env.GEO_DEVICE_DIGEST;
if (deviceDigest && (process.env.GEO_MANAGED !== 'true' || process.env.GEO_NATIVE_KEY_FILE ||
    process.env.QWEN_TRANSPORT !== 'quark' || process.env.DOUBAO_TRANSPORT !== 'native' ||
    process.env.YUANBAO_TRANSPORT !== 'native')) throw Error('Invalid cloud device configuration');
const device = deviceDigest ? new (await import('./device.js')).Device(deviceDigest) : undefined;
const workerToken = windowsPilot() || device ? process.env.WORKER_TOKEN?.trim() : required('WORKER_TOKEN');
const workers = device?.workers ?? workerClient(workerToken, {
  doubao: process.env.DOUBAO_WORKER_URL,
  yuanbao: process.env.YUANBAO_WORKER_URL,
  qwen: process.env.QWEN_WORKER_URL,
  kimi: process.env.KIMI_WORKER_URL,
  wenxin: process.env.WENXIN_WORKER_URL,
});
function siteOptions() {
  const secret = required('VAULT_SECRET');
  return { workers, origin: required('SITE_ORIGIN'), secret, vault: new Vault(required('VAULT_DIR'), secret) };
}

const timeout = timeoutMs();
const app = process.env.GEO_MANAGED === 'true'
  ? await (await import('./managed.js')).managedApi(siteOptions(), timeout, device)
  : await (await import('./api.js')).createApi(required('API_TOKEN'), {
    ask: (platform, question, signal) => isWeb(platform)
      ? workers.ask(platform, question, signal)
      : askOfficial(platform, question, signal),
    ready: workers.ready,
    timeoutMs: timeout,
  }, process.env.SITE_ORIGIN ? siteOptions() : undefined);
app.enableShutdownHooks();
// A co-located Windows pilot has no Compose port mapping to protect this listener.
await app.listen(3000, process.env.GEO_NATIVE_KEY_FILE ? '127.0.0.1' : '0.0.0.0');
