// Outbound only. The device token never reaches a browser worker, and the
// local worker credential never travels on the cloud connection.
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { z } from 'zod';

const ports = { qwen:3101, doubao:3102, yuanbao:3103, kimi:3104, wenxin:3105 };
const platform = z.enum(Object.keys(ports));
const key = z.string().regex(/^[a-f0-9]{64}$/);
const device = z.strictObject({
  token: key,
  platforms: z.array(platform).min(1).max(5).refine(list => new Set(list).size === list.length),
  url: z.string().refine(value => {
    if (!/^ws:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/device\/v1$/.test(value) &&
        !/^wss:\/\/[^/\\?#@\s]+\/device\/v1$/.test(value)) return false;
    const url = URL.parse(value);
    return url && url.hostname && url.port !== '0' && url.pathname === '/device/v1';
  }),
});
const identity = z.object({ id:z.uuid(), platform });
const shared = { ...identity.shape, profile:key };
const command = z.discriminatedUnion('op', [
  z.strictObject({ ...shared, op:z.literal('ready') }),
  z.strictObject({ ...shared, op:z.literal('ask'),
    question:z.string().max(4000).regex(/\S/).refine(s => !s.includes('\0') && !/\p{Surrogate}/u.test(s)),
    continuation:z.strictObject({key:z.string().min(1).max(200), resume:z.boolean()}),
  }),
  z.strictObject({ ...shared, op:z.literal('takeover'), action:z.enum(['open','close']) }),
]);

async function execute(task, workerKey, signal) {
  const { platform, profile, op } = task;
  const base = 'http://127.0.0.1:' + ports[platform];
  const local = async (route, body) => {
    const response = await fetch(base + route, {
      method: body ? 'POST' : 'GET', redirect:'error',
      headers:{ Authorization:'Bearer ' + workerKey, 'Content-Type':'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(route === '/ask' ? 610_000 : 10_000)]),
    });
    if (!response.ok) throw Error('worker offline');
    const data = await response.json();
    if (route !== '/ask' && (data.platform !== platform ||
        data.transport !== (platform === 'qwen' ? 'quark' : 'native'))) throw Error('wrong worker');
    return data;
  };
  if (op === 'ask') return local('/ask', {platform,profile,question:task.question,continuation:task.continuation});
  // The takeover endpoint takes no platform field. Check identity before changing its state.
  const state = await local('/ready?profile=' + profile);
  return op === 'ready' ? state : local('/takeover', {profile,action:task.action});
}

export async function runLink({url, token, workerKey, platforms, onState = () => {}, signal = new AbortController().signal}) {
  if (!device.safeParse({url,token,platforms}).success || !key.safeParse(workerKey).success || token === workerKey)
    throw Error('请检查设备地址、平台列表及两份独立凭证。');
  let backoff = 1000;
  const seen = new Set();
  while (!signal.aborted) {
    await new Promise(resolveClosed => {
      const socket = new WebSocket(url, {
        headers:{Authorization:'Bearer ' + token}, followRedirects:false, handshakeTimeout:10_000,
        maxPayload:32*1024, perMessageDeflate:false,
      });
      const stop = () => socket.terminate();
      signal.addEventListener('abort', stop, {once:true});
      const expiry = setTimeout(stop, 75_000);
      socket.on('ping', () => { expiry.refresh(); backoff = 1000; });
      let connected = false, refused = false;
      socket.on('open', () => {
        connected = true;
        socket.send(JSON.stringify({type:'pull', platforms}));
        onState('connected');
      });
      socket.on('unexpected-response', (req, res) => {
        refused = true;
        onState(res.statusCode === 403 ? 'unauthorized' : res.statusCode === 409 ? 'busy' : 'offline');
        res.destroy();
        stop();
      });
      socket.on('error', () => { if (!connected && !refused && !signal.aborted) onState('offline'); stop(); });
      socket.on('close', () => {
        if (connected && !signal.aborted) onState('offline');
        clearTimeout(expiry);
        signal.removeEventListener('abort', stop);
        resolveClosed();
      });
      let active = 0;
      socket.on('message', async (frame, binary) => {
        if (binary || signal.aborted) return;
        let raw;
        try { raw = JSON.parse(frame.toString()); } catch { return; }
        const address = identity.safeParse(raw);
        if (!address.success) return;
        const {id,platform} = address.data;
        if (seen.has(id)) return;
        seen.add(id);
        if (seen.size > 1024) seen.delete(seen.values().next().value);
        const request = command.safeParse(raw);
        const result = {id,platform,ok:false};
        if (request.success && platforms.includes(platform) && active < 32) {
          active++;
          try {
            result.data = await execute(request.data, workerKey, signal);
            result.ok = true;
          } catch { /* No replay or diagnostic payload on transport errors. */ }
          finally { active--; }
        }
        // A lost reply must never be sent on another connection or trigger another ask.
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(result));
      });
    });
    if (signal.aborted) return;
    await delay(backoff, undefined, {signal}).catch(e => { if (!signal.aborted) throw e; });
    backoff = Math.min(backoff * 2, 30_000);
  }
}

export function readConfig() {
  const root = process.env.GEO_WINDOWS_ROOT;
  if (!root || !isAbsolute(root) || (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(root)))
    throw Error('root');
  const dir = resolve(root, 'data');
  for (let path = dir; dirname(path) !== path; path = dirname(path)) {
    if (!lstatSync(path).isDirectory()) throw Error('directory');
  }
  function read(name) {
    const file = join(dir, name);
    const info = lstatSync(file);
    if (!info.isFile() || info.nlink !== 1 || info.size > 8192) throw Error('file');
    return readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  }
  return { ...device.parse(JSON.parse(read('device.json'))), workerKey:read('worker.key') };
}

if (import.meta.main) {
  const control = new AbortController();
  for (const event of ['SIGINT','SIGTERM']) process.once(event, () => control.abort());
  try {
    const labels = {connected:'GEO 云端已连接。',offline:'连接中断，将自动重连。请核对网络和站点证书。',
      unauthorized:'设备尚未获准连接。请由团队核对出口白名单与设备登记摘要。',
      busy:'已有其他采集端在线。请先由团队安排切换。'};
    let last;
    await runLink({ ...readConfig(), signal:control.signal, onState(state) {
      if (last !== state) console.log(labels[state]);
      last = state;
    } });
  } catch {
    console.error('采集连接启动失败，请检查 GEO_WINDOWS_ROOT 下的设备配置与采集凭证。');
    process.exitCode = 1;
  }
}
