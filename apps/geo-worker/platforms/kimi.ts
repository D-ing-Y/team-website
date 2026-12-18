import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import type { Source } from '../../../packages/contracts/types.js';
import type { NativeAdapter, NativeContext } from './adapter.js';
import { addSource, collect, state, type ChatUI, type Evidence } from './page-utils.js';

const ui: ChatUI = {
  url: 'https://www.kimi.com/',
  conversation: /^\/chat\/[\w-]+\/?$/,
  // Windows first displays a p-prefixed placeholder in the UUID slot.
  // Only the later server address can identify a turn for recovery.
  draft: /^\/chat\/p[\da-f]{7}-(?:[\da-f]{4}-){3}[\da-f]{12}\/?$/i,
  editor: '.chat-input-editor[contenteditable=true]',
  send: '.send-button-container:not(.disabled):not([aria-disabled=true])',
  question: '.chat-content-item-user .user-content__text, .chat-content-item-user',
  answer: '.chat-content-item-assistant',
  done: '.segment-assistant-actions',
  busy: '[aria-busy=true], .thinking-container[data-status=thinking], .is-streaming',
  body: '.markdown-container .markdown',
  exclude: 'a.pua-ref-cite-tag',
  login: '.login-button, .login-modal, [data-testid=login-button]',
  avatar: 'img.user-avatar',
  profile: '.current-model',
};

export async function currentProfile(page: Page) {
  return page.locator(ui.profile).filter({ visible: true }).evaluateAll(([el]) => {
    const model = el?.querySelector<HTMLElement>('.model-name .name')?.innerText.trim();
    let mode = el?.querySelector<HTMLElement>('.current-effort, .effort-value')?.innerText.trim();
    const lines = (el as HTMLElement | undefined)?.innerText.trim().split('\n');
    if (!mode && lines?.length === 2 && lines[0] === model && /^(标准|进阶|极致)$/.test(lines[1])) mode = lines[1];
    return model && mode ? { model, mode } : null;
  });
}

async function select(ctx: NativeContext, field: 'model' | 'mode', label: string) {
  const { page, signal } = ctx;
  const button = page.locator(ui.profile).filter({ visible: true });
  signal.throwIfAborted();
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click({ timeout: 2500 });
  if (field === 'mode') {
    const effort = page.locator('button.effort-item:visible');
    if (await effort.getAttribute('aria-expanded', { timeout: 2000 }) !== 'true') {
      signal.throwIfAborted();
      await effort.click({ timeout: 2500 });
    }
  }
  const key = field === 'model' ? '.model-name .name' : '.effort-name';
  const options = page.locator((field === 'model' ? 'button.model-item' : 'button.effort-option') +
    '[role=menuitemradio]:visible:not([aria-disabled=true])');
  await options.first().waitFor({ timeout: 2500 });
  const matches = options.filter({ has: page.locator(key).and(page.getByText(label, { exact: true })) });
  if (await matches.count() !== 1) return false;
  signal.throwIfAborted();
  await matches.click({ timeout: 2500 });
  for (let i = 0; i < 25; i++) {
    if ((await currentProfile(page))?.[field] === label) return true;
    await delay(200, undefined, { signal });
  }
  return false;
}

async function evidence(ctx: NativeContext, root: Locator): Promise<Evidence> {
  const { page, signal } = ctx;
  const citations = await root.locator('a.pua-ref-cite-tag[href]').evaluateAll(nodes => nodes
    .filter(n => !n.closest('.thinking-container'))
    .map(n => ({ url: n.getAttribute('href'), site: n.getAttribute('data-site-name') })));
  const links = new Map<string, Source>();
  for (const c of citations) addSource(links, c.url, '', c.site?.trim());
  const trigger = root.locator('.ref-action:not(a, a *, .markdown *, .thinking-container *):visible').first();
  const drawer = page.locator('.side-console-container :is(.ref, .side-panel):visible');
  const hasPanel = await trigger.isVisible();
  const label = hasPanel ? await trigger.innerText({ timeout: 1000 }).catch(() => '') : '';
  const declared = label.match(/\d+/)?.[0];
  let readFailed = false, cards = 0;
  // Never replace or close a pre-existing drawer. A panel from a different
  // turn is not a fallback when there are no inline links.
  const existing = hasPanel && await drawer.count() > 0;
  if (hasPanel && !existing) {
    const url = page.url();
    const panel = page.locator('.side-console-container :is(.ref, .side-panel:has(.side-panel__content .sites)):visible');
    let opened = false;
    try {
      signal.throwIfAborted();
      await trigger.click({ timeout: 2000 });
      await panel.waitFor({ timeout: 3000 });
      opened = true;
      const items = panel.locator('.site-item[href]');
      await items.first().waitFor({ timeout: 3500 });
      const fromPanel = new Map<string, Source>();
      const rows = await items.evaluateAll(nodes => nodes.map(n => ({
        url: n.getAttribute('href'), title: n.querySelector('.site-title')?.textContent,
        site: n.querySelector('.site-name-text')?.textContent?.trim(),
      })));
      cards = rows.length;
      for (const item of rows) addSource(fromPanel, item.url, item.title, item.site);
      if (!links.size) {
        for (const [url, source] of fromPanel) links.set(url, source);
      } else {
        for (const [url, source] of links) source.title = fromPanel.get(url)?.title || '';
      }
    } catch {
      signal.throwIfAborted();
      readFailed = true;
    } finally {
      if (opened && !signal.aborted && page.url() === url) {
        const close = panel.locator('header.top-bar [aria-label="关闭"], svg.close[name=Close]').first();
        if (await close.isVisible().catch(() => false))
          await close.click({ timeout: 1200 }).catch(() => {});
      }
    }
  }
  const sources = [...links.values()];
  return { sources, diagnostics: {
    searched: hasPanel || citations.length > 0, declared: declared ? Number(declared) : null,
    inline: citations.length, cards, unique: sources.length,
    missingTitle: sources.filter(s => !s.title).length, readFailed: readFailed || existing,
  } };
}

export const kimi: NativeAdapter = {
  url: ui.url,
  state: page => state(page, ui),
  async ask(ctx) {
    const initial = await currentProfile(ctx.page);
    if (!ctx.resume && initial) {
      ctx.model ??= initial.model;
      ctx.mode ??= initial.mode;
    }
    const { model, mode } = ctx;
    return collect(ctx, ui, async change => {
      if (!initial || !model || !mode) return false;
      if (change) {
        try {
          if (initial.model !== model && !await select(ctx, 'model', model)) return false;
          // Model changes can reset the selected effort.
          if ((await currentProfile(ctx.page))?.mode !== mode && !await select(ctx, 'mode', mode)) return false;
        } catch {
          ctx.signal.throwIfAborted();
          return false;
        }
      }
      const current = await currentProfile(ctx.page);
      return current?.model === model && current.mode === mode;
    }, 'native_mode_unavailable', root => evidence(ctx, root));
  },
};
