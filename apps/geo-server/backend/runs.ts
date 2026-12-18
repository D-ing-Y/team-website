import type { Route } from './collectors.js';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { failure, retryBeforeSend, isWeb, platforms, legacyPlatforms, type Ask, type Outcome, type Platform, type Result,
  type Run, type BrowserPlatform } from '../../../packages/contracts/types.js';

export interface RunnerOptions {
  ask: Ask;
  width?: (platform:BrowserPlatform) => number;
  dispatch?: (platform:BrowserPlatform,question:string,signal:AbortSignal,step:{key:string;resume:boolean},route:Route)=>Promise<Outcome>;
  ready: (platform: BrowserPlatform, signal: AbortSignal) => Promise<boolean>;
  timeoutMs: number;
  pollMs?: number;
  ttlMs?: number;
  // Opt in only on the managed service. The standalone v1 scheduler is unchanged.
  recoveryMs?: number;
  held?: (platform: BrowserPlatform) => boolean;
  finalUnverified?: (platform: BrowserPlatform) => boolean;
}

export type Alert = {
  platform: BrowserPlatform; reason: string; deadline: string; questionIndex: number;
  stage: 'before_send' | 'after_send';
};

type Batch = {
  route:Route;
  deadline: number;
  pause?: (platform: BrowserPlatform, index:number, reason:string) => Promise<void>;
  id: string;
  total: number;
  finished: number;
  records: Map<number, Result>;
  pending: Set<Platform>;
  expiry?: NodeJS.Timeout;
  persist?: (result: Result) => Promise<void>;
};

// Abort cooperating adapters first, allowing a brief window for returning partial text.
export async function boundedAsk(
  operation: (signal: AbortSignal) => Promise<Outcome>,
  timeoutMs: number, parent: AbortSignal,
): Promise<Outcome> {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, parent]);
  const deadline = setTimeout(() => controller.abort(), timeoutMs);
  let force: NodeJS.Timeout | undefined;
  try {
    signal.throwIfAborted();
    const limit = new Promise<Outcome>((resolve) => {
      signal.addEventListener('abort', () => {
        force = setTimeout(() => resolve(failure('timeout', 'partial')), 500);
      }, { once: true });
    });
    const result = await Promise.race([operation(signal), limit]);
    if (signal.aborted && result.answer_status === 'completed') {
      return { ...result, answer_status: 'partial', error: 'timeout' };
    }
    return result;
  } catch {
    return signal.aborted ? failure('timeout', 'partial') : failure('request_failed');
  } finally {
    clearTimeout(deadline);
    clearTimeout(force);
  }
}

export class Runs {
  private readonly batches = new Map<string, Batch>();
  // One promise chain per platform, shared across batches.
  private readonly tails = new Map<Platform, Promise<void>>();
  private readonly paused = new Set<BrowserPlatform>();
  private readonly issues = new Map<string, Alert>();
  get alerts() { return [...this.issues.values()]; }
  private readonly stop = new AbortController();

  constructor(private readonly options: RunnerOptions) {}

  get empty() { return this.batches.size === 0; }
  get running() { return [...this.batches.values()].some(b => b.finished < b.total); }

  submit(questions: string[], selected: readonly Platform[] = legacyPlatforms, persist?: Batch['persist'], pause?: Batch['pause'], route:Route={}) {
    const id = randomUUID();
    const total = questions.length * selected.length;
    const batch: Batch = {
      id, total, persist, pause, route, deadline: Date.now() + (this.options.recoveryMs ?? 0), finished: 0, records: new Map(), pending: new Set(selected),
    };
    this.batches.set(id, batch);
    for (const platform of selected) {
      if(this.options.dispatch && isWeb(platform)){
        void this.process(batch,questions,platform);
        continue;
      }
      const tail = this.tails.get(platform) ?? Promise.resolve();
      const next = tail.then(() => this.process(batch, questions, platform));
      this.tails.set(platform, next);
    }
    return { run_id: id, status: 'running' as const, total };
  }

  get(id: string): Run | undefined {
    const batch = this.batches.get(id);
    if (!batch) return;
    return {
      run_id: id, status: batch.finished === batch.total ? 'completed' : 'running',
      total: batch.total, finished: batch.finished,
      paused_platforms: [...batch.pending].filter((p):p is BrowserPlatform=>isWeb(p) &&
        (this.paused.has(p)||[...this.issues.keys()].some(k=>k.startsWith(id+':'+p+':')))),
      results: [...batch.records].sort(([a], [b]) => a - b).map(([, result]) => result),
    };
  }

  private async waitUntilReady(platform: BrowserPlatform) {
    const signal = this.stop.signal;
    while (this.paused.has(platform) && !signal.aborted) {
      await sleep(this.options.pollMs ?? 15_000, undefined, { signal }).catch(() => {});
      if (signal.aborted) return;
      try {
        if (await this.options.ready(platform, AbortSignal.any([signal, AbortSignal.timeout(5_000)]))) {
          this.paused.delete(platform);
        }
      } catch {
        // A worker may be restarting with VNC enabled. No prompt is sent by this probe.
      }
    }
  }

  // One absolute deadline for the batch, never another ten minutes per question or retry.
  private async recover(batch: Batch, platform: BrowserPlatform, index: number, question: string): Promise<Outcome> {
    const key = batch.id + ':' + platform + ':' + index;
    let resume = false;
    let last: Outcome | undefined;
    let unverified: Outcome | undefined;
    let retries = 0;
    const signal = this.stop.signal;
    const remaining = () => Math.max(0, batch.deadline - Date.now());
    const wait = async (ms:number) => sleep(Math.min(remaining(),ms),undefined,{signal}).catch(()=>{});
    try {
      while (!signal.aborted && remaining() > 0) {
        if (last) {
          await wait(this.options.pollMs ?? Math.min(12_000, 3000 * (1 + Math.floor(retries / 3))));
          if (signal.aborted || !remaining()) break;
          if (this.options.held?.(platform)) continue;
          if (last.answer_status === 'needs_login' || last.error === 'manual_control' || last.error === 'worker_busy') {
            const probe = AbortSignal.any([signal,AbortSignal.timeout(Math.min(5_000,remaining()))]);
            if (!await this.options.ready(platform,probe).catch(()=>false)) continue;
          }
        }
        if (!remaining() || signal.aborted) break;
        const outcome = this.options.held?.(platform) ? failure('manual_control')
          : await boundedAsk(s => this.options.dispatch
              ? this.options.dispatch(platform,question,s,{key,resume},batch.route)
              : this.options.ask(platform,question,s,{key,resume}),
            Math.min(this.options.timeoutMs + 1500,remaining()),signal);
        if (outcome.answer_status === 'completed' && outcome.answer.trim()) {
          if (outcome.search_status === 'verified' || unverified || this.options.finalUnverified?.(platform)) return outcome;
          unverified = outcome; // A delayed source panel gets one more read, never a new prompt.
        }
        if (['native_unbound','native_mismatch','native_conflict'].includes(outcome.error ?? '')) return outcome;
        if (outcome.error === 'continuation_lost') {
          if (unverified) return unverified;
          if (last?.answer) return {...last,answer_status:'partial',error:'continuation_lost'};
          return last?.error==='send_uncertain' ? last : outcome;
        }
        // Once a send may have occurred this flag can never be reset, even on transport failure.
        resume ||= !retryBeforeSend(outcome.error);
        last = outcome;
        retries++;
        const reason = outcome.error || (unverified ? 'unverified' : 'empty_answer');
        const first=!this.issues.has(key);
        this.issues.set(key,{platform,reason,deadline:new Date(batch.deadline).toISOString(),
          stage:resume ? 'after_send' : 'before_send',questionIndex:index});
        if (first) {
          if (batch.pause) {
            while (!signal.aborted && remaining()) {
              try { await batch.pause(platform,index,reason); break; }
              catch { await wait(3000); }
            }
          }
        }
      }
      return unverified ?? { ...failure('recovery_timeout', last?.answer ? 'partial' : 'failed'), answer:last?.answer ?? '' };
    } finally {
      this.issues.delete(key);
    }
  }

  private async process(batch: Batch, questions: string[], platform: Platform) {
    // Only automatic cloud batches share a platform across separate machines.
    const width = isWeb(platform) && !batch.route.deviceId ? this.options.width?.(platform) ?? 1 : 1;
    let next = 0;
    const take = () => next++;
    await Promise.all(Array.from({length:Math.max(1,Math.min(width,questions.length))},
      () => this.collect(batch,questions,platform,take)));
    batch.pending.delete(platform);
    if (!batch.pending.size && !this.stop.signal.aborted) {
      if (batch.persist) {
        this.batches.delete(batch.id);
        return;
      }
      batch.expiry = setTimeout(() => this.batches.delete(batch.id), this.options.ttlMs ?? 3_600_000);
      batch.expiry.unref();
    }
  }

  private async collect(batch: Batch, questions: string[], platform: Platform, take:()=>number) {
    const web = isWeb(platform);
    for (let i = take(); i < questions.length; ) {
      const key = i * platforms.length + platforms.indexOf(platform);
      const managed = web && !!this.options.recoveryMs;
      if (web && !managed) await this.waitUntilReady(platform);
      if (this.stop.signal.aborted) return;
      batch.records.delete(key);
      // Worker enforces the same question deadline, leave transport time for its partial result.
      const result = managed ? await this.recover(batch,platform,i,questions[i]) : await boundedAsk(
        signal => this.options.ask(platform, questions[i], signal),
        this.options.timeoutMs + (web ? 1500 : 0), this.stop.signal,
      );
      batch.records.set(key, {
        ...result, question_index: i, question: questions[i], platform,
        channel: web ? 'consumer_web' : 'official_api',
      });
      // A failed database write must never repeat the platform call.
      while (batch.persist && !this.stop.signal.aborted) {
        try {
          await batch.persist(batch.records.get(key)!);
          break;
        } catch {
          console.warn('GEO 结果写入待重试');
          await sleep(3000, undefined, {signal:this.stop.signal}).catch(() => {});
        }
      }
      if (web && !managed && result.answer_status === 'needs_login') {
        this.paused.add(platform);
        // Only an explicit pre-send login interruption permits continuing this question.
        if (result.error === 'needs_login') continue;
      }
      batch.finished++;
      i = take();
    }
  }

  onModuleDestroy() {
    this.stop.abort();
    for (const batch of this.batches.values()) clearTimeout(batch.expiry);
    this.batches.clear();
  }
}
