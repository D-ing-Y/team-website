import { failure, outcomeSchema, type Continuation, type WebPlatform } from './types.js';
import { loginState, workerState, type LoginCommand, type LoginState } from './site-contract.js';

export function workerClient(token: string, urls: Record<WebPlatform, string | undefined>) {
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  async function status(platform: WebPlatform, signal: AbortSignal, profile?: string): Promise<LoginState> {
    const url = urls[platform];
    if (!url) return { state: 'offline' };
    const path = new URL('/ready', url);
    if (profile) path.searchParams.set('profile', profile);
    const res = await fetch(path, { headers, signal, redirect: 'error' });
    if (!res.ok) return { state: 'offline' };
    const data = await res.json() as { ready: boolean; platform: string; state?: string };
    if (data.platform !== platform) return { state: 'offline' };
    if (platform==='qwen' && process.env.QWEN_TRANSPORT==='quark') return workerState.parse(data);
    return loginState.parse({ state: data.state ?? (data.ready ? 'ready' : 'idle') });
  }
  async function takeover(platform: WebPlatform, profile: string, action: 'open' | 'close'): Promise<LoginState> {
    const url = urls[platform];
    if (!url) return { state: 'offline' };
    const res = await fetch(new URL('/takeover', url), {
      method: 'POST', headers, signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({ profile, action }), redirect: 'error',
    });
    if (!res.ok) return { state: 'offline' };
    return workerState.parse(await res.json());
  }
  return {
    openLive: (platform: WebPlatform, profile: string) => takeover(platform, profile, 'open'),
    closeLive: (platform: WebPlatform, profile: string) => takeover(platform, profile, 'close'),
    async ask(platform: WebPlatform, question: string, signal: AbortSignal, profile?: string, continuation?: Continuation) {
      const url = urls[platform];
      if (!url) return failure('worker_not_configured');
      const res = await fetch(new URL('/ask', url), {
        method: 'POST', headers, signal, body: JSON.stringify({ platform, question, profile, continuation }), redirect: 'error',
      });
      if (!res.ok) return failure('worker_http_' + res.status);
      const parsed = outcomeSchema.safeParse(await res.json());
      if (!parsed.success) return failure('invalid_worker_response');
      return parsed.data;
    },
    status,
    async ready(platform: WebPlatform, signal: AbortSignal, profile?: string) {
      return (await status(platform, signal, profile)).state === 'ready';
    },
    async login(platform: WebPlatform, profile: string, command: LoginCommand): Promise<LoginState> {
      const url = urls[platform];
      if (!url) return { state: 'offline' };
      const res = await fetch(new URL('/login', url), {
        method: 'POST', headers, signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({ ...command, profile }), redirect: 'error',
      });
      if (!res.ok) return { state:'offline', error:'worker_http_' + res.status };
      return loginState.parse(await res.json());
    },
  };
}
