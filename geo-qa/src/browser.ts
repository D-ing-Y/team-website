import type { BrowserContext, Page } from 'playwright';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { homes, loginFrame, loginState, profileSchema, restrictNavigation, type LoginAction, type LoginResult } from './web/login.js';
import { failure, type Outcome, type WebPlatform } from './types.js';
import { askWeb, isReady, needsLogin } from './web/index.js';
import { boundedAsk } from './runs.js';

export interface Session {
  platform: WebPlatform;
  ready(): Promise<boolean>;
  ask(question: string): Promise<Outcome>;
}

export class BrowserSession implements Session {
  private page?: Page;
  private busy = false;
  private openPending = false;
  private gateSeen = false;
  private readonly closing = new AbortController();

  constructor(
    readonly platform: WebPlatform,
    private readonly context: BrowserContext,
    private readonly deadline: number,
    private readonly personal = false,
    private readonly linked = true,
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
    if (state === 'login') this.gateSeen = true;
    // A brand-new account cannot be authenticated before seeing a provider sign-in flow.
    if (state === 'ready' && !this.linked && !this.gateSeen) return 'loading';
    return state;
  }

  private async waitForLanding(page: Page, cold = true) {
    // Guest editors can render seconds before their login buttons during hydration.
    // Restored profiles also need a quiet period before their first ready result.
    const start = Date.now();
    let readySince = 0;
    while (Date.now() - start < 8_000) {
      const state = await this.state(page);
      if (state === 'login' || state === 'offline') return;
      readySince = state === 'ready' ? readySince || Date.now() : 0;
      if (readySince && Date.now() - readySince >= 600 && (!cold || Date.now() - start >= 3000)) return;
      await sleep(150);
    }
  }

  async userState(): Promise<LoginResult> {
    if (this.busy) return { state: 'busy' };
    const current = this.context.pages().at(-1);
    if (!current) return { state: 'offline' };
    return { state: await this.state(current) };
  }

  async login(action: LoginAction): Promise<LoginResult> {
    if (!this.personal) return { state: 'offline' };
    if (this.busy) return { state: 'busy' };
    const active = this.context.pages().at(-1);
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
    if (result.state !== 'ready') return result;
    await this.waitForLanding(page, false);
    return this.userState();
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
    // Login can finish in a new tab.
    for (const page of this.context.pages().reverse()) {
      if (this.official(page) && await isReady(this.platform, page).catch(() => false)) {
        this.page = page;
        return true;
      }
    }
    return false;
  }

  async ask(question: string) {
    if (this.busy) return failure('worker_busy');
    this.busy = true;
    try {
      const result = await boundedAsk(async signal => {
        const current = this.page;
        if (current && this.official(current) && await needsLogin(this.platform, current)) {
          return failure('needs_login', 'needs_login');
        }
        signal.throwIfAborted();
        const page = await this.open();
        signal.throwIfAborted();
        if (this.personal) await this.waitForLanding(page);
        if (!this.official(page) || (this.personal && await this.state(page) !== 'ready')) return failure('needs_login', 'needs_login');
        return askWeb(this.platform, page, question, signal);
      }, this.deadline, this.closing.signal);
      if (result.error === 'timeout') {
        // Interrupt any pending Playwright actions before freeing this worker.
        await this.page?.close().catch(() => {});
      }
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
  private starting = 0;
  private closing = false;

  constructor(
    readonly platform: WebPlatform,
    private readonly root: string,
    private readonly launch: (path: string) => Promise<BrowserContext>,
    private readonly deadline: number,
    private readonly idleMs = 300_000,
  ) {}

  private path(profile: string) {
    return join(this.root, 'site-profiles', profileSchema.parse(profile));
  }

  private async release(profile: string) {
    const existing = this.active.get(profile);
    if (!existing) return;
    clearTimeout(existing.timer);
    this.active.delete(profile);
    await existing.session.onModuleDestroy();
  }

  private async acquire(profile: string) {
    const existing = this.active.get(profile);
    if (existing) return existing;
    if (this.active.size + this.starting >= 3) return;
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
          if (this.active.get(profile) === item) this.active.delete(profile);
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
        }, this.idleMs);
        item.timer.unref();
      }
    }
  }

  async status(profile: string, action?: LoginAction): Promise<LoginResult> {
    return this.exclusive<LoginResult>(profile, { state: 'busy' }, { state: 'offline' }, async () => {
      const dir = this.path(profile);
      const exists = await stat(dir).then(s => s.isDirectory(), () => false);
      if (action?.action === 'disconnect') {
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

  ask(profile: string, question: string) {
    return this.exclusive<Outcome>(profile, failure('worker_busy'), failure('browser_unavailable'), async () => {
      if (!await stat(this.path(profile)).then(s => s.isDirectory(), () => false)) {
        return failure('needs_login', 'needs_login');
      }
      const item = await this.acquire(profile);
      if (!item) return failure('worker_busy');
      if ((await item.session.userState()).state !== 'ready') return failure('needs_login', 'needs_login');
      item.viewing = false;
      return item.session.ask(question);
    });
  }

  async onModuleDestroy() {
    this.closing = true;
    await Promise.all([...this.active.keys()].map(profile => this.release(profile)));
  }
}
