import { lstatSync, readFileSync } from 'node:fs';
import { failure, outcomeSchema, type BrowserPlatform, type Continuation, type Platform, type WebPlatform } from '../../../packages/contracts/types.js';
import { loginState, workerState, type LoginCommand, type LoginState } from './site-contract.js';

// Only the managed service can connect to a native Chrome worker. Never fall
// back to another profile or to a container after a desktop goes offline.
export function desktopTransport(platform: Platform) {
  if (platform === 'qwen' && process.env.QWEN_TRANSPORT === 'quark') return 'quark';
  if (platform === 'kimi' || platform === 'wenxin' ||
      (platform === 'doubao' && process.env.DOUBAO_TRANSPORT === 'native') ||
      (platform === 'yuanbao' && process.env.YUANBAO_TRANSPORT === 'native')) return 'native';
}

const loopback = (url:string) => /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(url) && URL.canParse(url);
export function windowsPilot(system=process.platform) {
  return system==='win32' && process.env.GEO_MANAGED==='true' && !!process.env.GEO_NATIVE_KEY_FILE;
}
export function windowsQuark(url:string|undefined,system=process.platform) {
  return windowsPilot(system) && desktopTransport('qwen')==='quark' && !!url && loopback(url);
}

function desktopKey() {
  const file = process.env.GEO_NATIVE_KEY_FILE;
  if (process.env.GEO_MANAGED !== 'true' || !file) return;
  try {
    const info = lstatSync(file);
    if (!info.isFile() || info.nlink !== 1 || info.size !== 64) return;
    const value = readFileSync(file,'utf8');
    if (/^[a-f0-9]{64}$/.test(value)) return value;
  } catch { /* Disabled until restarted with a valid local credential. */ }
}

export function workerClient(token: string | undefined, urls: Partial<Record<BrowserPlatform, string>>) {
  const nativeKey = desktopKey();
  function endpoint(platform: BrowserPlatform) {
    const url = urls[platform];
    if (!url) return;
    const local = desktopTransport(platform) === 'native' || (platform === 'qwen' && windowsQuark(url));
    const key = local ? nativeKey : token;
    if (!key || (local && !loopback(url))) return;
    return { url, headers:{ authorization:'Bearer ' + key, 'content-type':'application/json' } };
  }
  async function status(platform: BrowserPlatform, signal: AbortSignal, profile?: string): Promise<LoginState> {
    const worker = endpoint(platform);
    if (!worker) return { state:'offline' };
    const path = new URL('/ready', worker.url);
    if (profile) path.searchParams.set('profile', profile);
    const res = await fetch(path, { headers:worker.headers, signal, redirect:'error' });
    if (!res.ok) return { state:'offline' };
    const data = await res.json() as { ready:boolean; platform:string; state?:string };
    if (data.platform !== platform) return { state:'offline' };
    const transport = desktopTransport(platform);
    if (transport) {
      const parsed = workerState.parse(data);
      if (parsed.transport !== transport || typeof parsed.held !== 'boolean' || parsed.reason === undefined ||
          (parsed.state === 'ready' && !data.ready)) return {state:'offline'};
      return parsed;
    }
    return loginState.parse({ state:data.state ?? (data.ready ? 'ready' : 'idle') });
  }
  async function takeover(platform: BrowserPlatform, profile: string, action: 'open' | 'close'): Promise<LoginState> {
    const worker = endpoint(platform);
    if (!worker) return { state:'offline' };
    const signal=AbortSignal.timeout(45_000);
    // /takeover has no platform field. A swapped local port must not change
    // a different account's hold even if both workers share one credential.
    if (desktopTransport(platform)==='native' && (await status(platform,signal,profile)).transport!=='native') {
      return {state:'offline'};
    }
    const res = await fetch(new URL('/takeover', worker.url), {
      method:'POST', headers:worker.headers, signal,
      body:JSON.stringify({profile,action}), redirect:'error',
    });
    if (!res.ok) return { state:'offline' };
    const data = await res.json() as { platform?:string };
    if (desktopTransport(platform) && data.platform !== platform) return {state:'offline'};
    return workerState.parse(data);
  }
  return {
    openLive: (platform: BrowserPlatform, profile: string) => takeover(platform, profile, 'open'),
    closeLive: (platform: BrowserPlatform, profile: string) => takeover(platform, profile, 'close'),
    async ask(platform: BrowserPlatform, question: string, signal: AbortSignal, profile?: string, continuation?: Continuation) {
      const worker = endpoint(platform);
      if (!worker || (desktopTransport(platform) === 'native' && (!profile || !continuation))) return failure('worker_not_configured');
      const res = await fetch(new URL('/ask', worker.url), {
        method:'POST', headers:worker.headers, signal, body:JSON.stringify({platform,question,profile,continuation}), redirect:'error',
      });
      if (!res.ok) return failure('worker_http_' + res.status);
      const parsed = outcomeSchema.safeParse(await res.json());
      if (!parsed.success) return failure('invalid_worker_response');
      return parsed.data;
    },
    status,
    async ready(platform: BrowserPlatform, signal: AbortSignal, profile?: string) {
      const item = await status(platform, signal, profile);
      return item.state === 'ready' && !item.held && !item.reason;
    },
    async login(platform: WebPlatform, profile: string, command: LoginCommand): Promise<LoginState> {
      const worker = endpoint(platform);
      if (!worker || desktopTransport(platform)) return {state:'offline'};
      const res = await fetch(new URL('/login', worker.url), {
        method:'POST', headers:worker.headers, signal:AbortSignal.timeout(45_000),
        body:JSON.stringify({...command,profile}), redirect:'error',
      });
      if (!res.ok) return { state:'offline', error:'worker_http_' + res.status };
      return loginState.parse(await res.json());
    },
  };
}
