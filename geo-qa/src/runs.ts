import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { failure, isWeb, platforms, type Ask, type Outcome, type Platform, type Result,
  type Run, type WebPlatform } from './types.js';

export interface RunnerOptions {
  ask: Ask;
  ready: (platform: WebPlatform, signal: AbortSignal) => Promise<boolean>;
  timeoutMs: number;
  pollMs?: number;
  ttlMs?: number;
}

type Batch = {
  id: string;
  total: number;
  finished: number;
  records: Map<number, Result>;
  pending: Set<Platform>;
  expiry?: NodeJS.Timeout;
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
  private readonly paused = new Set<WebPlatform>();
  private readonly stop = new AbortController();

  constructor(private readonly options: RunnerOptions) {}

  get empty() { return this.batches.size === 0; }
  get running() { return [...this.batches.values()].some(b => b.finished < b.total); }

  submit(questions: string[], selected: readonly Platform[] = platforms) {
    const id = randomUUID();
    const total = questions.length * selected.length;
    const batch: Batch = {
      id, total, finished: 0, records: new Map(), pending: new Set(selected),
    };
    this.batches.set(id, batch);
    for (const platform of selected) {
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
      paused_platforms: [...this.paused].filter(p => batch.pending.has(p)),
      results: [...batch.records].sort(([a], [b]) => a - b).map(([, result]) => result),
    };
  }

  private async waitUntilReady(platform: WebPlatform) {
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

  private async process(batch: Batch, questions: string[], platform: Platform) {
    const web = isWeb(platform);
    for (let i = 0; i < questions.length; ) {
      const key = i * platforms.length + platforms.indexOf(platform);
      if (web) await this.waitUntilReady(platform);
      if (this.stop.signal.aborted) return;
      batch.records.delete(key);
      // Worker enforces the same question deadline, leave transport time for its partial result.
      const result = await boundedAsk(
        signal => this.options.ask(platform, questions[i], signal),
        this.options.timeoutMs + (web ? 1500 : 0), this.stop.signal,
      );
      batch.records.set(key, {
        ...result, question_index: i, question: questions[i], platform,
        channel: web ? 'consumer_web' : 'official_api',
      });
      if (web && result.answer_status === 'needs_login') {
        this.paused.add(platform);
        // Only an explicit pre-send login interruption permits continuing this question.
        if (result.error === 'needs_login') continue;
      }
      batch.finished++;
      i++;
    }
    batch.pending.delete(platform);
    if (!batch.pending.size && !this.stop.signal.aborted) {
      batch.expiry = setTimeout(() => this.batches.delete(batch.id), this.options.ttlMs ?? 3_600_000);
      batch.expiry.unref();
    }
  }

  onModuleDestroy() {
    this.stop.abort();
    for (const batch of this.batches.values()) clearTimeout(batch.expiry);
    this.batches.clear();
  }
}
