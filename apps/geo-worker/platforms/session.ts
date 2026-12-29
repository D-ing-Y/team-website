import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright';
import { z } from 'zod';
import { continuationSchema, failure, questionSchema, retryBeforeSend } from '../../../packages/contracts/types.js';
import { DoubaoAttempt } from './doubao.js';
import { doubao as doubaoUI } from '../../../packages/shared/web/selectors.js';
import { conversationPath } from '../../../packages/shared/web/conversation.js';
import type { NativeAdapter, NativeContext, NativeOutcome } from './adapter.js';

export const ports = { doubao: 3102, yuanbao: 3103, kimi: 3104, wenxin: 3105 } as const;
export type NativePlatform = keyof typeof ports;
export const profile = z.string().regex(/^[a-f0-9]{64}$/);
const choice = z.string().trim().min(1).max(80).optional();
export const request = z.strictObject({
  platform: z.enum(['doubao','yuanbao','kimi','wenxin']), profile, question: questionSchema,
  continuation: continuationSchema, model: choice, mode: choice,
});
type Request = z.infer<typeof request>;
type RecordData = {
  hash: string;
  binding?: NativeContext['binding'];
  model?: string;
  mode?: string;
  answer?: string;
  result?: NativeOutcome;
  expired?: true;
};
const digest = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
function persist(file: string, record: RecordData) {
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(record), { flag: 'wx', mode: 0o600, flush: true });
  renameSync(tmp, file);
}
const retention = 7 * 86400_000;

// Only the dedicated page can be driven. No page choice, navigation URL or
// CDP endpoint is accepted over HTTP. Never replace a human draft.
const editors = {
  doubao: doubaoUI.editor,
  yuanbao: '.ql-editor[contenteditable=true]',
  kimi: '.chat-input-editor[contenteditable=true]',
  wenxin: 'textarea.ci-textarea',
};
export class NativeSession {
  private active?: AbortController;
  private hold?: 'manual' | 'verification' | 'capacity';
  private pending?: { file: string; attempt: DoubaoAttempt };
  private lastSweep = 0;
  readonly dir: string;
  readonly origin: string;

  constructor(readonly platform: NativePlatform, readonly adapter: NativeAdapter,
    readonly connect: () => Promise<Page | undefined>, base: string) {
    this.origin = new URL(adapter.url).origin;
    this.dir = join(base, 'jobs-' + platform);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (lstatSync(this.dir).isSymbolicLink()) throw Error('Invalid native job directory');
    this.sweep();
  }
  private sweep() {
    if (Date.now() - this.lastSweep < 3600_000) return;
    // Keep the one-way deduplication marker even when the reply expires.
    for (const name of readdirSync(this.dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const file = join(this.dir, name);
      const stat = lstatSync(file);
      if (!stat.isFile() || Date.now() - stat.mtimeMs < retention) continue;
      const old: RecordData = JSON.parse(readFileSync(file, 'utf8'));
      if (!old.expired) persist(file, { hash: old.hash, expired: true });
    }
    this.lastSweep = Date.now();
  }
  private owns(page: Page) {
    return !page.isClosed() && URL.parse(page.url())?.origin === this.origin;
  }
  private async inspect() {
    const page = await this.connect().catch(() => undefined);
    if (!page || !this.owns(page)) return { state: 'offline' as const };
    const state = await this.adapter.state(page).catch(() => 'loading' as const);
    if (state === 'verification') this.hold ??= 'verification';
    return { state, page };
  }
  async status(action?: 'open' | 'close') {
    if (action === 'open') {
      this.hold = 'manual';
      this.active?.abort();
    }
    const { state: current } = await this.inspect();
    if (action === 'close' && current === 'ready' && !this.active) this.hold = undefined;
    const reason = current === 'ready' || current === 'loading' ? this.hold ?? null : current;
    const state = current === 'offline' ? 'offline' : reason ? 'login' : current;
    return { platform: this.platform, transport: 'native', state, reason, ready: state === 'ready', held: !!this.hold };
  }
  async ask(input: Request, timeout: number): Promise<NativeOutcome> {
    if (input.platform !== this.platform) return failure('native_conflict');
    if (this.active) return failure('worker_busy');
    const task = this.active = new AbortController();
    const signal = AbortSignal.any([task.signal, AbortSignal.timeout(timeout)]);
    let sent = false;
    try {
      this.sweep();
      const { question, continuation, model, mode } = input;
      const file = join(this.dir, digest([input.profile, continuation.key]) + '.json');
      const hash = digest([question,model,mode]);
      sent = existsSync(file);
      const saved: RecordData = sent ? JSON.parse(readFileSync(file,'utf8')) : { hash, model, mode };
      if (saved.hash !== hash) return failure('native_conflict');
      if (saved.result && Date.now() - lstatSync(file).mtimeMs < retention) return saved.result;
      const pending = this.pending?.file === file ? this.pending.attempt : undefined;
      if (saved.expired || (sent && !saved.binding && !pending?.turn) || (!sent && continuation.resume))
        return failure('native_unbound');
      const { page, state } = await this.inspect();
      if (this.hold || state === 'login' || state === 'verification') {
        return failure(sent ? 'login_after_send' : 'needs_login', 'needs_login');
      }
      if (!page || state !== 'ready') return failure(sent ? 'native_interrupted'
        : state === 'capacity' ? 'native_capacity' : 'native_not_ready');
      if (pending && pending.page !== page) return failure('native_mismatch');
      const address = () => this.origin + (this.platform === 'yuanbao' || this.platform === 'doubao'
        ? conversationPath(page) : new URL(page.url()).pathname);
      if (saved.binding && saved.binding.url !== address()) return failure('native_mismatch');
      if (!sent) {
        if (this.pending) {
          const prior = this.pending.attempt;
          // A failed read need not leave the next job blocked by our own
          // untouched text. The document handle still checks its ownership.
          if (prior.page === page) await prior.cleanup(true);
          await prior.close();
          this.pending = undefined;
        }
        const draft = await page.locator(editors[this.platform]).filter({ visible:true }).evaluateAll((nodes, expected) => {
          const texts = nodes.map(e => (e instanceof HTMLTextAreaElement ? e.value : (e as HTMLElement).innerText).trim());
          if (expected && texts.includes(expected)) return 'same';
          const attachment = expected && nodes.some(el => el.querySelector('img,video,audio,[contenteditable=false]'));
          return texts.some(Boolean) || attachment ? 'other' : null;
        }, this.platform === 'doubao' ? question.trim() : '');
        if (draft) {
          // A user can submit an identical pre-existing draft while we wait.
          // Don't let a later before-send retry duplicate it.
          if (this.platform === 'doubao' && draft === 'same') {
            persist(file, saved);
            return failure('native_conflict');
          }
          return failure('native_draft');
        }
        signal.throwIfAborted();
        // The existing web adapters use their own verified new-chat controls.
        if ((this.platform === 'kimi' || this.platform === 'wenxin') && address() !== this.adapter.url) {
          await page.goto(this.adapter.url, { waitUntil:'domcontentloaded', timeout:15_000 });
          const until = Date.now() + 10_000;
          while (this.owns(page) && await this.adapter.state(page) === 'loading' && Date.now() < until)
            await delay(200, undefined, {signal});
          if (!this.owns(page) || await this.adapter.state(page) !== 'ready') return failure('native_not_ready');
        }
      }
      signal.throwIfAborted();
      const doubao = this.platform === 'doubao' && !sent ? new DoubaoAttempt(page) : pending;
      if (doubao && !sent) this.pending = { file, attempt: doubao };
      const ctx: NativeContext = {
        doubao,
        page, question, signal, resume:sent, model:saved.model, mode:saved.mode, binding:saved.binding,
        beforeSend: () => {
          signal.throwIfAborted();
          if (sent || !this.owns(page) || this.hold) throw Error('Blocked send');
          saved.model = ctx.model;
          saved.mode = ctx.mode;
          persist(file, saved);
          sent = true;
        },
        bind: (url, turn) => {
          if (!sent || !turn || !this.owns(page) || address() !== url ||
              (saved.binding && (saved.binding.turn !== turn || saved.binding.url !== url))) throw Error('Turn changed');
          if (!saved.binding) {
            saved.binding = {url,turn};
            persist(file,saved);
          }
        },
        saveAnswer: text => {
          if (!sent || !saved.binding || !this.owns(page) || address() !== saved.binding.url) throw Error('Unbound answer');
          if (text && text !== saved.answer) {
            saved.answer = text;
            persist(file,saved);
          }
        },
      };
      const result = await this.adapter.ask(ctx);
      if (doubao && !sent) {
        const clean = await doubao.cleanup(false);
        await doubao.close();
        this.pending = undefined;
        if (!clean || result.error === 'native_conflict') {
          // Human input or an uncertain manual send during composition. Keep
          // a durable no-retry marker even when the original receipt is lost.
          persist(file, saved);
          return failure('native_conflict');
        }
      }
      if (result.error === 'capacity' || result.error === 'verification') this.hold ??= result.error;
      if (sent && result.answer_status === 'completed' && result.answer.trim()) {
        if (!saved.binding || !this.owns(page) || address() !== saved.binding.url) return failure('native_mismatch');
        delete saved.answer;
        saved.result = result;
        persist(file,saved);
        if (doubao) {
          await doubao.cleanup(true);
          await doubao.close();
          this.pending = undefined;
        }
      } else if (sent && retryBeforeSend(result.error)) return failure('native_interrupted','partial');
      else if (!sent && result.answer_status === 'needs_login')
        return result.error === 'capacity' ? failure('native_capacity') : failure('needs_login','needs_login');
      else if (!sent && signal.aborted) return failure('timeout_before_send');
      return result;
    } catch {
      return failure(sent ? 'native_interrupted' : signal.aborted ? 'timeout_before_send' : 'native_not_ready');
    } finally {
      this.active = undefined;
    }
  }
}
