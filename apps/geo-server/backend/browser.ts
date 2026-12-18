import type { BrowserContext, Page } from 'playwright';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { homes, loginFrame, loginState, openLogin, profileSchema, restrictNavigation, retryVerification, type LoginAction, type LoginResult } from '../../../packages/shared/web/login.js';
import { failure, type Continuation, type Outcome, type WebPlatform } from '../../../packages/contracts/types.js';
import { askWeb, isReady, needsLogin, readWebAnswer, type WebTurn } from '../../../packages/shared/web/index.js';
import { boundedAsk } from './runs.js';

export interface Session {
  platform: WebPlatform;
  ready(): Promise<boolean>;
  ask(question: string): Promise<Outcome>;
}

// The post-SMS editor may be a guest editor shown while a second challenge loads.
const loginQuietMs = 5000;
const liveMs = 10 * 60_000;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export class BrowserSession implements Session {
  private page?: Page;
  private busy = false;
  private openPending = false;
  private gateSeen = false;
  private candidate?: { page: Page; since: number };
  private pending?: { key: string; digest: string; page: Page; turn: WebTurn };
  private readonly closing = new AbortController();

  constructor(
    readonly platform: WebPlatform,
    private readonly context: BrowserContext,
    private readonly deadline: number,
    private readonly personal = false,
    private linked = true,
  ) {}

  private official(page: Page) {
    return !page.isClosed() && URL.parse(page.url())?.origin === new URL(homes[this.platform]).origin;
  }

  private async open() {
    const page = await this.context.newPage();
    this.page = page;
    // This is a dedicated profile. Leave only the current page for the administrator.
    for (const other of this.context.pages()) {
      if (other !== page) await other.close().catch(() => {});
    }
    const response = await page.goto(homes[this.platform], { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (!response?.ok()) throw new Error('homepage_unavailable');
    return page;
  }

  private async state(page: Page): Promise<LoginResult['state']> {
    const state = await loginState(this.platform, page);
    if (state !== 'ready') {
      this.candidate = undefined;
      if (state === 'login') this.gateSeen = true;
      return state;
    }
    // Check every caller, including readiness probes and paused task recovery.
    // A guest editor is neither proof of login nor permission to close its tab.
    if (!this.gateSeen) return this.linked ? 'ready' : 'loading';
    if (this.candidate?.page !== page) this.candidate = { page, since: Date.now() };
    if (Date.now() - this.candidate.since < loginQuietMs) return 'loading';
    this.candidate = undefined;
    this.gateSeen = false;
    this.linked = true;
    return 'ready';
  }

  private async waitForLanding(page: Page) {
    // Guest editors can render seconds before their login buttons during hydration.
    // Restored profiles also need a quiet period before their first ready result.
    const start = Date.now();
    let readySince = 0;
    while (Date.now() - start < 8_000) {
      const state = await this.state(page);
      if (state === 'login' || state === 'offline') return;
      readySince = state === 'ready' ? readySince || Date.now() : 0;
      if (readySince && Date.now() - readySince >= 600 && Date.now() - start >= 3000) return;
      await sleep(150);
    }
  }

  async userState(): Promise<LoginResult> {
    if (this.busy) return { state: 'busy' };
    // Readiness probes must never navigate away from a held conversation.
    // Only the explicit takeover control may recover a manually closed tab.
    if (this.pending?.page.isClosed()) return { state: 'offline' };
    let current = this.pending?.page ?? this.context.pages().at(-1);
    if (!current && this.personal && this.page?.isClosed() && !this.shuttingDown) {
      current = await this.open();
      await this.waitForLanding(current);
    }
    if (!current) return { state: 'offline' };
    return { state: await this.state(current) };
  }

  // noVNC shows the actual X11 window. A pending turn must never be replaced
  // by a new login tab or reloaded in order to start a takeover.
  async showLive(): Promise<LoginResult> {
    if (this.pending?.page.isClosed()) this.pending = undefined;
    let page = this.pending?.page ?? this.context.pages().at(-1);
    if (!this.pending && (!page || await this.state(page) === 'offline')) {
      page = await this.open();
      await this.waitForLanding(page);
    }
    if (!page || page.isClosed()) return { state: 'offline' };
    await page.bringToFront();
    if (!this.pending && await this.state(page) === 'login') {
      await openLogin(this.platform, page).catch(() => {});
    }
    return { state: await this.state(page) };
  }

  async login(action: LoginAction): Promise<LoginResult> {
    if (!this.personal) return { state: 'offline' };
    if (this.busy) return { state: 'busy' };
    const active = this.context.pages().at(-1);
    if (active && this.platform === 'qwen' && action.action === 'refresh' && await retryVerification(active)) {
      this.gateSeen = true;
      this.candidate = undefined;
      this.openPending = false;
      return { state: 'login', error: 'verification_loading' };
    }
    if (action.action === 'start' || action.action === 'refresh') this.openPending = true;
    let page = active;
    if (!page || action.action === 'refresh' ||
      (action.action === 'start' && await this.state(page) === 'offline')) {
      page = await this.open();
      await this.waitForLanding(page);
    }
    const state = await this.state(page);
    if (state === 'offline' || state === 'loading') return { state };
    const command = this.openPending ? { profile: action.profile, action: 'start' as const } : action;
    this.openPending = false;
    const result = await loginFrame(this.platform, page, command);
    // Return a non-interactive loading frame during the quiet period. Do not
    // hold the worker lock or preserve a stale SMS image while waiting.
    return result.state === 'ready' ? this.userState() : result;
  }

  async start() {
    if (this.personal) {
      await this.waitForLanding(await this.open());
    } else {
      await this.open().catch(() => console.warn('browser_landing_unavailable'));
    }
  }

  get shuttingDown() { return this.closing.signal.aborted; }

  async ready() {
    if (this.busy) return false;
    if (this.personal) return (await this.userState()).state === 'ready';
    // Login can finish in a new tab.
    for (const page of this.context.pages().reverse()) {
      if (this.official(page) && await isReady(this.platform, page).catch(() => false)) {
        this.page = page;
        return true;
      }
    }
    return false;
  }

  // The polling loop yields between reads. A takeover never aborts a click
  // in flight or assumes that an unacknowledged question was not sent.
  pauseAfterSend() {
    if (!this.busy || !this.pending) return false;
    this.pending.turn.pause = true;
    return true;
  }

  async ask(question: string, continuation?: Continuation) {
    if (this.busy) return failure('worker_busy');
    this.busy = true;
    try {
      const previous = this.pending;
      if (continuation && (continuation.resume || previous?.key === continuation.key)) {
        if (!previous || previous.key !== continuation.key || previous.digest !== digest(question) ||
            previous.page !== this.page || !this.official(previous.page)) return failure('continuation_lost');
        previous.turn.pause = false;
        const state = await this.state(previous.page);
        if (state === 'login' || (state === 'loading' && this.gateSeen)) return failure('login_after_send', 'needs_login');
        return await boundedAsk(signal =>
          readWebAnswer(this.platform, previous.page, question, signal, previous.turn),
        this.deadline, this.closing.signal);
      }
      this.pending = undefined;
      let attempted = false;
      const result = await boundedAsk(async signal => {
        const current = this.page;
        if (current && this.official(current) && await needsLogin(this.platform, current)) {
          return failure('needs_login', 'needs_login');
        }
        signal.throwIfAborted();
        // Qwen starts a separate conversation through its own UI in this tab.
        // Never replace a live login/verification page or reload a pending turn.
        const reuse = this.platform === 'qwen' && current && !current.isClosed() ? current : undefined;
        const page = reuse ?? await this.open();
        signal.throwIfAborted();
        if (this.personal && !reuse) await this.waitForLanding(page);
        if (!this.official(page) || (this.personal && await this.state(page) !== 'ready')) return failure('needs_login', 'needs_login');
        return askWeb(this.platform, page, question, signal, turn => {
          // Commit the association before even attempting to click, so an
          // uncertain acknowledgement can only lead to a read of this page.
          attempted = true;
          if (continuation) this.pending = { key: continuation.key, digest: digest(question), page, turn };
        });
      }, this.deadline, this.closing.signal);
      if (result.answer_status === 'needs_login' && continuation) {
        this.candidate = undefined;
        this.gateSeen = true;
      }
      if (result.error === 'timeout' && (!continuation || !attempted)) {
        // Legacy workers and pre-click timeouts interrupt all pending actions.
        // Managed post-click timeouts keep the exact tab for recovery.
        await this.page?.close().catch(() => {});
        if (continuation) return failure('timeout_before_send');
      }
      if (continuation && !attempted && result.error === 'request_failed') return failure('browser_unavailable');
      return result;
    } finally {
      this.busy = false;
    }
  }

  async onModuleDestroy() {
    this.closing.abort();
    await this.context.close();
  }
}

// Only the worker's authenticated API may supply a server-derived profile hash.
// No branch here opens the root profile or reads browser storage.
type Personal = {
  session: BrowserSession;
  timer?: NodeJS.Timeout;
  viewing: boolean;
  linked: boolean;
};
export class ProfileSessions {
  private readonly active = new Map<string, Personal>();
  private readonly locks = new Set<string>();
  private live?: { profile: string; expires: number };
  private opening?: { profile: string };
  private starting = 0;
  private closing = false;

  constructor(
    readonly platform: WebPlatform,
    private readonly root: string,
    private readonly launch: (path: string) => Promise<BrowserContext>,
    private readonly deadline: number,
    private readonly idleMs = 300_000,
    readonly managed = false,
  ) {}

  private path(profile: string) {
    return join(this.root, 'site-profiles', profileSchema.parse(profile));
  }

  private async release(profile: string) {
    const existing = this.active.get(profile);
    if (!existing) return;
    this.endLive(profile);
    clearTimeout(existing.timer);
    this.active.delete(profile);
    await existing.session.onModuleDestroy();
  }

  private async acquire(profile: string) {
    const existing = this.active.get(profile);
    if (existing) return existing;
    if (this.active.size + this.starting >= (this.managed ? 1 : 3)) return;
    this.starting++;
    try {
      const dir = this.path(profile);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const context = await this.launch(dir);
      const linked = await stat(join(dir, '.site-linked')).then(s => s.isFile(), () => false);
      const item: Personal = {
        session: new BrowserSession(this.platform, context, this.deadline, true, linked), viewing: false, linked,
      };
      try {
        context.on('close', () => {
          clearTimeout(item.timer);
          if (this.active.get(profile) === item) {
            this.endLive(profile);
            this.active.delete(profile);
          }
        });
        await restrictNavigation(this.platform, context);
        await item.session.start();
        if (this.closing) throw new Error('closing');
        this.active.set(profile, item);
        return item;
      } catch (error) {
        await context.close();
        throw error;
      }
    } finally {
      this.starting--;
    }
  }

  // Per-profile exclusion covers context launch, credentials, login frames, and questions.
  private async exclusive<T>(profile: string, busy: T, offline: T, operation: () => Promise<T>): Promise<T> {
    if (this.closing) return offline;
    if (this.locks.has(profile)) return busy;
    this.locks.add(profile);
    try {
      return await operation();
    } catch {
      return offline;
    } finally {
      this.locks.delete(profile);
      const item = this.active.get(profile);
      if (item && !this.closing) {
        clearTimeout(item.timer);
        item.timer = setTimeout(() => {
          void this.exclusive(profile, undefined, undefined, () => this.release(profile));
        }, this.managed ? Math.max(liveMs + 60_000, this.idleMs) : this.idleMs);
        item.timer.unref();
      }
    }
  }

  isLive(profile?: string) {
    return !!this.live && this.live.expires > Date.now() && this.active.has(this.live.profile)
      && (profile === undefined || this.live.profile === profile);
  }

  // Identity, not just the profile, distinguishes two successive connections.
  liveIdentity(profile: string): object | undefined {
    return this.isLive(profile) ? this.live : undefined;
  }

  endLive(profile?: string) {
    if (!profile || this.live?.profile === profile) this.live = undefined;
    if (!profile || this.opening?.profile === profile) this.opening = undefined;
  }

  async openLive(profile: string): Promise<LoginResult> {
    if (!this.managed) return { state: 'offline' };
    if (this.opening || (this.isLive() && !this.isLive(profile))) return { state: 'busy' };
    const opening = this.opening = { profile };
    try {
      // A browser may still be waiting for an answer when an operator notices
      // trouble. Let the worker finish any interaction before handing over.
      if (this.locks.has(profile) && this.active.get(profile)?.session.pauseAfterSend()) {
        const until = Date.now() + 9000;
        while (this.locks.has(profile) && this.opening === opening && Date.now() < until) await sleep(50);
      }
      if (this.opening !== opening) return { state: 'offline' };
      return await this.exclusive<LoginResult>(profile, { state: 'busy' }, { state: 'offline' }, async () => {
        const item = await this.acquire(profile);
        if (!item) return { state: 'busy' };
        const result = await item.session.showLive();
        if (this.opening !== opening) return { state: 'offline' };
        if (['ready', 'login', 'loading'].includes(result.state)) {
          this.live = { profile, expires: Date.now() + liveMs };
        }
        return result;
      });
    } finally {
      if (this.opening === opening) this.opening = undefined;
    }
  }

  async status(profile: string, action?: LoginAction): Promise<LoginResult> {
    return this.exclusive<LoginResult>(profile, { state: 'busy' }, { state: 'offline' }, async () => {
      const dir = this.path(profile);
      const exists = await stat(dir).then(s => s.isDirectory(), () => false);
      if (action?.action === 'disconnect') {
        if (this.opening || this.isLive(profile)) return { state: 'busy' };
        await this.release(profile);
        // Rotate only the selected user's directory. Never remove the admin profile or a volume.
        if (exists) await rename(dir, join(this.root, 'site-profiles', 'detached-' + randomUUID()));
        return { state: 'idle' };
      }
      const start = action && ['start', 'refresh'].includes(action.action);
      if (!start && (!exists || (action && !this.active.get(profile)?.viewing))) return { state: 'idle' };
      const item = await this.acquire(profile);
      if (!item) return { state: 'busy' };
      if (start) item.viewing = true;
      if (action?.action === 'close') item.viewing = false;
      const result = action && action.action !== 'close'
        ? await item.session.login(action)
        : await item.session.userState();
      if (result.state === 'ready' && !item.linked) {
        // This local marker contains no account data and is not sufficient to pass readiness checks.
        await writeFile(join(dir, '.site-linked'), '', { mode: 0o600 });
        item.linked = true;
      }
      if (result.state === 'ready' && action) item.viewing = false;
      return result;
    });
  }

  ask(profile: string, question: string, continuation?: Continuation) {
    return this.exclusive<Outcome>(profile, failure('worker_busy'), failure('browser_unavailable'), async () => {
      if (this.opening || this.isLive(profile)) return failure('manual_control');
      // Resume never calls acquire(), start(), or userState(), even on worker
      // restart. A missing in-memory association is not permission to resend.
      if (continuation?.resume) {
        const existing = this.active.get(profile);
        if (!existing) return failure('continuation_lost');
        return existing.session.ask(question, continuation).catch(() => failure('continuation_lost'));
      }
      if (!await stat(this.path(profile)).then(s => s.isDirectory(), () => false)) {
        return failure('needs_login', 'needs_login');
      }
      const item = await this.acquire(profile);
      if (!item) return failure('worker_busy');
      if ((await item.session.userState()).state !== 'ready') return failure('needs_login', 'needs_login');
      // A paused job may resume between two login frame polls. Keep that view
      // valid until its own poll sees ready instead of reporting a false idle.
      return item.session.ask(question, continuation).catch(() => failure('request_failed'));
    });
  }

  async onModuleDestroy() {
    this.closing = true;
    await Promise.all([...this.active.keys()].map(profile => this.release(profile)));
  }
}
