import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import type { SiteOptions } from './site.js';
import { managedRun, workerState, type LoginState } from './site-contract.js';
import { browserPlatformSchema, continuationSchema, failure, outcomeSchema, retryBeforeSend,
  sourceSchema, type BrowserPlatform, type Continuation } from '../../../packages/contracts/types.js';

const hex = /^[a-f0-9]{64}$/;
const pull = z.strictObject({
  type: z.literal('pull'),
  platforms: z.array(browserPlatformSchema).min(1).max(browserPlatformSchema.options.length)
    .refine(items => new Set(items).size === items.length),
});
const identity = { id: z.uuid(), platform: browserPlatformSchema };
const reply = z.discriminatedUnion('ok', [
  z.strictObject({ ...identity, ok: z.literal(true), data: z.unknown() }),
  z.strictObject({ ...identity, ok: z.literal(false) }),
]);
const state = z.strictObject({
  platform: browserPlatformSchema, state: workerState.shape.state,
  transport: z.enum(['native', 'quark']), held: z.boolean(), ready: z.boolean(),
  reason: workerState.shape.reason.unwrap(), model: z.enum(['quick', 'max']).optional(),
});
const link = z.string().refine(value => {
  const url = URL.parse(value);
  return !!url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
});
const metadata = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));
// Permit local timing and source diagnostics, but strip them before storage.
const outcome = z.strictObject({
  ...outcomeSchema.shape,
  sources: z.array(z.strictObject({ ...sourceSchema.shape, url: link })),
  citations: z.array(z.strictObject({ rank: z.number().int().positive(), url: link, tags: z.array(z.string()) })).optional(),
  diagnostics: metadata.optional(), measurement: metadata.optional(),
}).transform(({ diagnostics, measurement, ...data }) => data);
type Command = { op: 'ready' } | { op: 'takeover'; action: 'open' | 'close' }
  | { op: 'ask'; question: string; continuation: Continuation };
type Pending = { platform: BrowserPlatform; finish: (data?: unknown) => void };
const budget = 10 * 60_000;

// A single authenticated desktop pulls work. Nothing is queued for its successor.
// Only these three operations cross the boundary, never a URL or a browser command.
export class Device {
  private readonly expected: Buffer;
  private readonly hub = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 1024 * 1024 });
  private server?: Server;
  private socket?: WebSocket;
  private platforms = new Set<BrowserPlatform>();
  private readonly pending = new Map<string, Pending>();
  private readonly dispatched = new Map<string, number>();

  constructor(digest: string) {
    if (!hex.test(digest)) throw Error('Invalid device credential digest');
    this.expected = Buffer.from(digest, 'hex');
  }

  bind(server: Server) {
    if (this.server) throw Error('Device already bound');
    this.server = server;
    server.on('upgrade', this.upgrade);
  }

  private readonly upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const reject = (status: string) => socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    socket.on('error', () => socket.destroy());
    if (req.url !== '/device/v1') {
      if (this.server?.listenerCount('upgrade') === 1) reject('404 Not Found');
      return;
    }
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token || req.headersDistinct.authorization?.length !== 1 || req.headers.origin !== undefined ||
        !timingSafeEqual(this.expected, createHash('sha256').update(token).digest())) return reject('403 Forbidden');
    if (this.socket) return reject('409 Conflict');
    this.hub.handleUpgrade(req, socket, head, ws => this.connect(ws));
  };

  private connect(ws: WebSocket) {
    this.socket = ws;
    let alive = true;
    const heartbeat = setInterval(() => {
      if (this.socket !== ws || !alive || !this.platforms.size) return this.drop(ws);
      alive = false;
      ws.ping();
    }, 15_000).unref();
    ws.on('pong', () => { alive = true; });
    ws.on('error', () => this.drop(ws));
    ws.once('close', () => { clearInterval(heartbeat); this.drop(ws); });
    ws.on('message', (data, binary) => {
      if (this.socket !== ws) return;
      if (binary) return this.drop(ws);
      let raw: unknown;
      try { raw = JSON.parse(data.toString()); } catch { return this.drop(ws); }
      if (!this.platforms.size) {
        const registration = pull.safeParse(raw);
        if (!registration.success) return this.drop(ws);
        this.platforms = new Set(registration.data.platforms);
        return;
      }
      const parsed = reply.safeParse(raw);
      if (!parsed.success) return this.drop(ws);
      const result = parsed.data;
      const call = this.pending.get(result.id);
      if (!call) return; // Late or duplicate response.
      if (call.platform !== result.platform) return this.drop(ws);
      call.finish(result.ok ? result.data : undefined);
    });
  }

  private drop(ws: WebSocket) {
    if (this.socket !== ws) return;
    this.socket = undefined;
    this.platforms.clear();
    for (const call of this.pending.values()) call.finish();
    ws.terminate();
  }

  onModuleDestroy() {
    this.server?.off('upgrade', this.upgrade);
    if (this.socket) this.drop(this.socket);
    this.hub.close();
    this.dispatched.clear();
  }

  // Undefined means definitely not dispatched. After ws.send, timeout, malformed
  // replies and socket loss all mean that a submission may already have occurred.
  private send(platform: BrowserPlatform, profile: string | undefined, command: Command, signal: AbortSignal) {
    const ws = this.socket;
    if (!ws || ws.readyState !== WebSocket.OPEN || !this.platforms.has(platform) || !profile ||
        !hex.test(profile) || signal.aborted || this.pending.size >= 32 || ws.bufferedAmount >= 512 * 1024) return;
    const id = randomUUID();
    return new Promise<unknown>(resolve => {
      const finish = (data?: unknown) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        resolve(data);
      };
      const abort = () => finish();
      const timer = setTimeout(abort, command.op === 'ask' ? budget : 12_000).unref();
      signal.addEventListener('abort', abort, { once: true });
      this.pending.set(id, { platform, finish });
      try {
        ws.send(JSON.stringify({ id, platform, profile, ...command }), error => { if (error) this.drop(ws); });
      } catch { this.drop(ws); }
    });
  }

  private async status(platform: BrowserPlatform, signal: AbortSignal, profile?: string, action?: 'open' | 'close'): Promise<LoginState> {
    const data = await this.send(platform, profile, action ? { op: 'takeover', action } : { op: 'ready' }, signal);
    const parsed = state.safeParse(data);
    if (!parsed.success || parsed.data.platform !== platform ||
        parsed.data.transport !== (platform === 'qwen' ? 'quark' : 'native') ||
        parsed.data.ready !== (parsed.data.state === 'ready') ||
        (parsed.data.ready && (parsed.data.held || parsed.data.reason))) return { state: 'offline' };
    return workerState.parse(parsed.data);
  }

  readonly workers: SiteOptions['workers'] = {
    status: (platform, signal, profile) => this.status(platform, signal, profile),
    ready: async (platform, signal, profile) => (await this.status(platform, signal, profile)).state === 'ready',
    login: async () => ({ state: 'offline' }),
    openLive: (platform, profile) => this.status(platform, AbortSignal.timeout(12_000), profile, 'open'),
    closeLive: (platform, profile) => this.status(platform, AbortSignal.timeout(12_000), profile, 'close'),
    ask: async (platform, question, signal, profile, continuation) => {
      const step = continuationSchema.safeParse(continuation);
      if (!step.success || !managedRun.shape.questions.element.safeParse(question).success) return failure('native_conflict');
      const key = [platform, profile, step.data.key].join(':');
      const now = Date.now();
      for (const [id, until] of this.dispatched) if (until <= now) this.dispatched.delete(id);
      // Retain only IDs, across reconnects, beyond the shared batch deadline.
      if (!step.data.resume && this.dispatched.has(key)) return failure('send_uncertain');
      if (!this.dispatched.has(key) && this.dispatched.size >= 4096) return failure('worker_busy');
      const result = this.send(platform, profile, { op: 'ask', question, continuation: step.data }, signal);
      if (!result) return failure('worker_not_configured');
      this.dispatched.set(key, now + budget + 120_000);
      const response = outcome.safeParse(await result);
      if (!response.success) return failure('send_uncertain');
      const data = response.data;
      if ((data.answer_status === 'completed' && !data.answer.trim()) ||
          (data.search_status === 'verified' && !data.search_evidence) ||
          (data.search_evidence === 'source_panel' && !data.sources.length)) return failure('invalid_worker_response');
      if (!step.data.resume && retryBeforeSend(data.error) && !data.answer &&
          data.answer_status !== 'completed') this.dispatched.delete(key);
      return data;
    },
  };
}
