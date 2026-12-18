import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import { failure, type Source } from '../../../packages/contracts/types.js';
import type { NativeContext, NativeOutcome, NativeState } from './adapter.js';

export interface ChatUI {
  url: string;
  conversation: RegExp;
  draft?: RegExp;
  editor: string;
  send: string;
  question: string;
  answer: string;
  done: string;
  busy: string;
  body: string;
  exclude: string;
  login: string;
  avatar: string;
  profile: string;
}

export async function state(page: Page, ui: ChatUI): Promise<NativeState> {
  const url = new URL(page.url());
  if (url.origin !== new URL(ui.url).origin || !(url.pathname === '/' || ui.conversation.test(url.pathname))) return 'loading';
  return page.evaluate(({ editor, login, avatar, profile, body, question }) => {
    const overlay = [...document.querySelectorAll<HTMLElement>(
      '[role=dialog], [role=alert], .toast, [class*="login-modal"], [class*="verify-dialog"], [class*="error-message"]'
    )].filter(el => el.checkVisibility()).map(el => el.innerText).join('\n');
    if ([...document.querySelectorAll('#captcha, iframe[src*="captcha"], [class*="captcha-container"]')].some(el => el.checkVisibility()) ||
        /安全验证|异常访问|账号存在异常|操作过于频繁|请完成验证|滑动验证/.test(overlay)) return 'verification';
    const notices = [...document.querySelectorAll<HTMLElement>(login + ', [role=button], button, a, span, p, div')]
      .filter(el => !el.childElementCount && !el.closest(body + ', ' + question + ', ' + editor))
      .filter(el => /登录|高峰期算力不足|订阅会员可进入优先队列|额度已用完|次数已达上限/.test(el.textContent ?? '') && el.checkVisibility());
    if (/高峰期算力不足|订阅会员可进入优先队列|额度已用完|已达今日使用上限|次数已达上限/.test(overlay + notices.map(el => el.innerText).join(''))) return 'capacity';
    if (/登录|验证码登录/.test(overlay) || notices.some(el => /^(登录|立即登录|重新登录|请先登录|登录后使用|登录已失效|扫码登录|登录\s*[\/／]\s*注册)$/.test(el.innerText.trim())) ||
        [...document.querySelectorAll(login)].some(el => el.checkVisibility())) return 'login';
    return [...document.querySelectorAll(avatar)].some(el => el.checkVisibility()) &&
      [...document.querySelectorAll(editor)].some(el => el.checkVisibility()) &&
      [...document.querySelectorAll(profile)].some(el => el.checkVisibility()) ? 'ready' : 'loading';
  }, { editor: ui.editor, login: ui.login, avatar: ui.avatar, profile: ui.profile, body: ui.body, question: ui.question });
}

type Profile = (change: boolean) => Promise<boolean>;
async function draft(editor: Locator) {
  return editor.evaluate(el => el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
    ? el.value : (el as HTMLElement).innerText);
}

async function submit(ctx: NativeContext, ui: ChatUI, profile: Profile, profileError: string) {
  const { page, question, signal } = ctx;
  const editor = page.locator(ui.editor).filter({ visible: true });
  const empty = async () => new URL(page.url()).pathname === '/' &&
    !await page.locator(ui.question + ', ' + ui.answer).count();
  if (!await empty() || (await draft(editor)).trim()) return failure('new_chat_failed');
  if (!await profile(true)) return failure(profileError);
  if (!await empty() || (await draft(editor)).trim()) return failure('new_chat_failed');
  signal.throwIfAborted();
  await editor.fill(question, { timeout: 4000 });
  const send = page.locator(ui.send).filter({ visible: true });
  if (!await send.click({ trial: true, timeout: 3000 }).then(() => true, () => false)) return failure('input_failed');
  const status = await state(page, ui);
  if (status !== 'ready') return status === 'loading' ? failure('browser_unavailable') : failure(status, 'needs_login');
  if (!await profile(false)) return failure(profileError);
  if (!await empty() || await draft(editor) !== question.replace(/\r\n/g, '\n')) return failure('input_failed');
  signal.throwIfAborted();
  ctx.beforeSend();
  // Kimi can replace the entire document on submit. After the send boundary
  // even an interrupted click may have reached the server. Only observe it.
  await send.click({ timeout: 2500, noWaitAfter: true }).catch(error => {
    if (page.isClosed() || signal.aborted) throw error;
  });
}

// Every fresh task starts in an empty conversation. Recovery is pinned to
// the same conversation and ordinal, even if a later turn repeats the text.
async function snapshot(page: Page, ui: ChatUI, question: string, index: number, pathname: string) {
  return page.evaluate(({ q, a, done, busy, body, exclude, question, index, pathname }) => {
    if (location.pathname !== pathname) return null;
    const answers = document.querySelectorAll(a);
    const root = answers[index] as HTMLElement | undefined;
    const prev = answers[index - 1];
    const match = [...document.querySelectorAll<HTMLElement>(q)].some(el =>
      !el.closest(a) && el.checkVisibility() && el.innerText.trim() === question.trim() &&
      (!prev || !!(prev.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) &&
      (!root || !!(el.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING)));
    if (!match) return null;
    if (!root || !(root.matches(done) || root.querySelector(done)) ||
        [...root.querySelectorAll<HTMLElement>(busy)].some(el => el.checkVisibility())) return '';
    const parts = [...root.querySelectorAll<HTMLElement>(body)].filter(el =>
      el.checkVisibility() && !el.closest('.thinking-container'));
    return parts.map(el => {
      if (!el.querySelector(exclude)) return el.innerText.trim();
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(exclude).forEach(n => n.remove());
      clone.querySelectorAll('br, p, div, li, tr, h1, h2, h3, h4, pre').forEach(n => n.after('\n'));
      return clone.textContent?.trim();
    }).filter(Boolean).join('\n\n').replace(/[\u200B\uFEFF]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  }, { q: ui.question, a: ui.answer, done: ui.done, busy: ui.busy, body: ui.body, exclude: ui.exclude, question, index, pathname });
}

export function addSource(sources: Map<string, Source>, raw: unknown, title: unknown, site?: string) {
  if (typeof raw !== 'string') return false;
  const url = URL.parse(raw);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
  url.hash = '';
  const name = typeof title === 'string' ? title.trim() : '';
  const prior = sources.get(url.href);
  if (!prior) sources.set(url.href, { url: raw.trim(), title: name, site: site || url.hostname });
  else if (!prior.title) prior.title = name;
  return true;
}

export interface Evidence {
  sources: Source[];
  diagnostics: NonNullable<NativeOutcome['diagnostics']>;
  citations?: unknown[];
}

export async function collect(ctx: NativeContext, ui: ChatUI, profile: Profile, profileError: string,
  read: (root: Locator) => Promise<Evidence>): Promise<NativeOutcome> {
  const { page, signal, binding } = ctx;
  signal.throwIfAborted();
  if (ctx.resume !== !!binding) return failure('continuation_lost');
  const status = await state(page, ui);
  if (status !== 'ready') return status === 'loading' ? failure('browser_unavailable') : failure(status, 'needs_login');
  if (ctx.resume) {
    if (new URL(page.url()).origin + new URL(page.url()).pathname !== binding?.url ||
        !await profile(false)) return failure('continuation_lost');
  } else {
    const issue = await submit(ctx, ui, profile, profileError);
    if (issue) return issue;
  }

  const index = binding ? Number(binding.turn.split('#').at(-1)) - 1 : 0;
  if (!Number.isSafeInteger(index) || index < 0) return failure('continuation_lost');
  let target = binding, text = '', since = 0;
  const start = Date.now();
  while (Date.now() - start < 180000) {
    signal.throwIfAborted();
    const { origin, pathname } = new URL(page.url());
    const url = origin + pathname, turn = pathname + '#' + (index + 1);
    if (origin !== new URL(ui.url).origin || (target && (target.url !== url || target.turn !== turn))) return failure('continuation_lost');
    let answer: string | null = null;
    try {
      if (ui.conversation.test(pathname) && !ui.draft?.test(pathname))
        answer = await snapshot(page, ui, ctx.question, index, pathname);
      if (!target && answer !== null) {
        ctx.bind(url, turn);
        target = { url, turn };
      }
      const current = await state(page, ui);
      if (current !== 'ready' && current !== 'loading') return failure(current, 'needs_login');
    } catch (error) {
      // Chrome invalidates evaluate() during the first top-level navigation.
      if (page.isClosed() || Date.now() - start >= 20000 ||
          !/execution context was destroyed|cannot find context|navigation/i.test(String(error))) throw error;
      await delay(200, undefined, { signal });
      continue;
    }
    if (answer == null) {
      if (Date.now() - start > 20000 && !ui.draft?.test(pathname)) return failure(target ? 'continuation_lost' : 'send_uncertain');
    }
    if (!answer || answer !== text) {
      since = Date.now();
      text = answer || '';
    } else if (Date.now() - since >= 1800) {
      signal.throwIfAborted();
      ctx.saveAnswer(text);
      let data: Evidence;
      try {
        data = await read(page.locator(ui.answer).nth(index));
      } catch {
        signal.throwIfAborted();
        data = { sources: [], diagnostics: { readFailed: true } };
      }
      signal.throwIfAborted();
      if (new URL(page.url()).pathname !== pathname) return failure('continuation_lost');
      if (await snapshot(page, ui, ctx.question, index, pathname) !== text) {
        since = Date.now();
        continue;
      }
      const verified = data.sources.length > 0;
      const error = data.diagnostics.readFailed ? 'source_panel_unavailable'
        : data.diagnostics.searched ? 'search_no_sources' : 'search_not_observed';
      return { ...data, answer_status: 'completed', answer: text, search_status: verified ? 'verified' : 'unverified',
        search_evidence: verified ? 'source_panel' : null, error: verified ? null : error };
    }
    await delay(400, undefined, { signal });
  }
  return failure('answer_timeout');
}
