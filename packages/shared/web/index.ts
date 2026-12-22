import { readDoubaoAnswer } from './doubao-turn.js';
import { conversationPath, formalConversation, notePause, observeConversation, type WebTurn } from './conversation.js';
import { hasVerification } from './verification.js';
import { readYuanbaoAnswer } from './yuanbao-answer.js';
import { findQwenTurn, readQwenAnswer } from './qwen-answer.js';
import { ensureQwenQuick } from './qwen-mode.js';
import { enableInternet } from './yuanbao-search.js';
import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import { failure, type Outcome, type WebPlatform } from '../../contracts/types.js';
import { doubao, qwen, selectors, yuanbao } from './selectors.js';
import { extractSearch } from './sources.js';

export type { WebTurn } from './conversation.js';

const action = { timeout: 3000 };
const visible = (page: Page, css: string) => page.locator(css).filter({ visible: true }).first();
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

export async function needsLogin(platform: WebPlatform, page: Page): Promise<boolean> {
  const ui = selectors[platform];
  if (await visible(page, ui.login).isVisible() || await hasVerification(platform, page)) return true;
  if (platform === 'doubao' && await visible(page, doubao.signIn).isVisible()) return true;
  // A promotion can mark the login button aria-hidden even while it is on screen.
  const prompts = page.getByText(/^(?:(?:立即|微信扫码|微信|未)?登录|登录可同步历史对话.*|请使用微信扫描二维码登录|请拖动下方滑块完成验证|通过验证以确保正常访问|验证失败)$/)
    .filter({ visible: true });
  // Quoted verification messages inside a question or answer are not a login gate.
  return prompts.evaluateAll((elements, exclude) => elements.some(el => !el.closest(exclude)),
    [ui.editor, ui.user, ui.assistant].join(', '));
}

export async function isReady(platform: WebPlatform, page: Page): Promise<boolean> {
  return !page.isClosed() && await visible(page, selectors[platform].editor).isVisible()
    && !await needsLogin(platform, page);
}

async function waitUntil(signal: AbortSignal, check: () => Promise<boolean>, timeout = 5000) {
  const deadline = Date.now() + timeout;
  do {
    signal.throwIfAborted();
    if (await check()) return;
    await delay(150, undefined, { signal });
  } while (Date.now() < deadline);
  throw new Error('control_not_ready');
}

// Each worker request opens a fresh /chat/ page. On the welcome screen the
// sidebar can inherit aria-disabled from an ancestor. Never force that click.
async function emptyDoubaoChat(page: Page, requireWelcome: boolean): Promise<boolean> {
  const location = URL.parse(page.url());
  if (!location || location.origin !== new URL(doubao.url).origin || !/^\/chat\/?$/.test(location.pathname)) return false;
  if (requireWelcome && !await visible(page, doubao.guidance).isVisible()) return false;
  const editor = visible(page, doubao.editor);
  if (!await editor.isVisible() || !await editor.isEditable(action)) return false;
  const empty = await editor.evaluate(el => {
    const text = el instanceof HTMLTextAreaElement ? el.value : (el as HTMLElement).innerText;
    return !text.trim() && !el.querySelector('img, video, audio, [contenteditable="false"]');
  }, undefined, action);
  const previous = [doubao.user, doubao.assistant, doubao.messages, doubao.panel, doubao.stop].join(', ');
  return empty && !await visible(page, previous).isVisible();
}

const qwenHistory = [qwen.user, qwen.assistant, qwen.panel + ' ' + qwen.cards, qwen.stop].join(', ');

async function freshQwenChat(page: Page, previousAddress?: string) {
  return !await visible(page, qwenHistory).isVisible() && conversationPath(page) !== previousAddress;
}

async function emptyQwenEditor(page: Page) {
  const editor = visible(page, qwen.editor);
  if (!await editor.isVisible() || !await editor.isEditable(action)) return false;
  return editor.evaluate(el => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[data-slate-placeholder]').forEach(node => node.remove());
    return !copy.textContent?.replace(/[\s\u200b\ufeff]/g, '') && !copy.querySelector('img, video, audio');
  }, undefined, action);
}

export async function newChat(platform: WebPlatform, page: Page, signal: AbortSignal) {
  signal.throwIfAborted();
  if (platform === 'doubao') {
    if (await emptyDoubaoChat(page, true)) {
      // Hydration may restore the previous thread after the editor renders.
      await delay(250, undefined, { signal });
      if (await emptyDoubaoChat(page, true)) return;
    }
    // A history title can also be named 新对话. Only use the dedicated control.
    const button = visible(page, doubao.newChat);
    await button.click({ timeout: 12_000 });
    await waitUntil(signal, () => emptyDoubaoChat(page, false));
    return;
  }
  if (platform === 'qwen') {
    // Close only the product's known promotion, never a login/verification dialog.
    const promotion = page.locator(qwen.promotion).first();
    // A reused tab must not accumulate a handler per question.
    await page.removeLocatorHandler(promotion);
    await page.addLocatorHandler(promotion, async dialog => {
      await dialog.getByRole('button', { name: '关闭', exact: true }).click(action);
    }, { times: 1 });
    const previousAddress = formalConversation(platform, page);
    // Prefer the native button. Some layouts use a plain sidebar text control.
    const exclude = [qwen.editor, qwen.user, qwen.assistant, qwen.panel, 'a[href*="/c/"]', 'a[href*="/chat/"]'].join(', ');
    const outsideThread = page.locator(':not(:is(' + exclude + '), :is(' + exclude + ') *)');
    const native = page.getByRole('button', { name: qwen.newChat }).and(outsideThread).first();
    const button = await native.isVisible() ? native
      : page.getByText(qwen.newChat).and(outsideThread).filter({ visible: true }).first();
    await button.click({ timeout: 12_000 });
    await waitUntil(signal, async () => await emptyQwenEditor(page) && await freshQwenChat(page, previousAddress));
    return previousAddress;
  }
  const ui = selectors[platform];
  const button = page.locator(ui.newChat).or(page.getByText(/^新建?对话$/)).filter({ visible: true }).first();
  await button.click({ timeout: 12_000 });
  // Do not interact with a residual thread or a stale drawer from the previous request.
  const history = page.locator([ui.user, ui.assistant, ui.panel + ' ' + ui.cards].join(', ')).filter({ visible: true });
  await waitUntil(signal, async () => await visible(page, ui.editor).isVisible() && !(await history.count()));
}

async function doubaoQuickMode(page: Page, signal: AbortSignal) {
  const mode = visible(page, doubao.mode);
  const switcher = visible(page, doubao.switcher);
  // A workspace task has its own submission flow. Confirm ordinary chat first.
  if (await mode.isVisible() || await switcher.isVisible()) {
    const chatting = async () => (await mode.innerText(action)).trim() === '对话';
    if (!await chatting()) {
      const chat = switcher.getByRole('button', { name: '对话', exact: true });
      await chat.click(action);
      await waitUntil(signal, chatting);
    }
  }
  const model = visible(page, doubao.model);
  const quick = async () => (await model.innerText(action)).trim() === '快速';
  if (await quick()) return;
  signal.throwIfAborted();
  await model.click(action);
  // The product currently renders option text without a menuitem role.
  const options = page.getByText('快速', { exact: true }).filter({ visible: true });
  await options.click(action);
  await waitUntil(signal, quick);
}

async function yuanbaoQuickMode(page: Page, signal: AbortSignal) {
  const mode = visible(page, yuanbao.mode);
  if (await mode.isVisible()) {
    if ((await mode.innerText(action)).trim() === '快速回答') return;
    const option = page.locator(yuanbao.quick).filter({ hasText: /^\s*快速回答/, visible: true }).first();
    await mode.click(action);
    if (await option.getAttribute('aria-checked', action) !== 'true') {
      await option.click(action);
      if (!await option.isVisible()) await mode.click(action);
      await waitUntil(signal, async () => await option.getAttribute('aria-checked', action) === 'true');
    }
    if (await option.isVisible()) await page.keyboard.press('Escape');
  } else {
    // Legacy Yuanbao renders a separate DeepThink toggle.
    const think = visible(page, yuanbao.think);
    const thinking = () => think.evaluate(el =>
      el.getAttribute('aria-pressed') === 'true' || el.className.includes('ThinkSelector_selected__'), undefined, action);
    if (await thinking()) {
      await think.click(action);
      await waitUntil(signal, async () => !await thinking());
    }
  }
}

async function currentTurn(platform: WebPlatform, page: Page, question: string, previous?: Locator): Promise<Locator | null> {
  if (platform === 'qwen') return findQwenTurn(page, question, previous);
  const ui = selectors[platform];
  const user = visible(page, ui.user);
  if (!await user.isVisible()) return null;
  const wrapper = user.locator(ui.prompt).first();
  const text = await (await wrapper.isVisible() ? wrapper : user).innerText(action);
  if (normalize(text) !== normalize(question)) return null;
  // New chat was empty. Only accept an assistant bubble following this question.
  const turn = visible(page, ui.assistant);
  if (!await turn.isVisible()) return null;
  const follows = await turn.evaluate((answer, selector) => {
    const prompt = document.querySelector(selector);
    return !!prompt && !!(prompt.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING);
  }, ui.user, action);
  return follows ? turn : null;
}

export async function askWeb(
  platform: WebPlatform, page: Page, question: string, signal: AbortSignal, beforeClick?: (turn: WebTurn) => void,
  composer?: { watch(editor: Locator, question: string): Promise<void>; arm(): Promise<boolean>; disarm(): Promise<void> },
): Promise<Outcome> {
  const ui = selectors[platform];
  let sent = false;
  let stage = 'new_chat_failed';
  const gate = () => failure(sent ? 'login_after_send' : 'needs_login', 'needs_login');
  const turn: WebTurn = {};
  try {
    signal.throwIfAborted();
    if (await needsLogin(platform, page)) return gate();
    const previous = formalConversation(platform, page);
    turn.previousAddress = await newChat(platform, page, signal);
    if (platform !== 'qwen' && previous !== formalConversation(platform, page)) turn.previousAddress = previous;
    if (platform === 'qwen') {
      if (await needsLogin(platform, page)) return gate();
      stage = 'qwen_mode_switch_failed';
      const error = await ensureQwenQuick(page, signal);
      if (error) return await needsLogin(platform, page) ? gate() : failure(error);
    } else if (platform === 'doubao') {
      stage = 'quick_mode_unavailable';
      await doubaoQuickMode(page, signal);
    } else {
      stage = 'quick_mode_unavailable';
      await yuanbaoQuickMode(page, signal);
      stage = 'internet_toggle_unavailable';
      await enableInternet(page, signal);
    }
    stage = 'input_failed';
    const editor = visible(page, ui.editor);
    const textarea = platform === 'doubao' && await editor.evaluate(el => el.tagName === 'TEXTAREA', undefined, action);
    if (composer || platform === 'qwen' || (platform === 'doubao' && !textarea)) {
      // Slate and ProseMirror must receive the input event. fill() can leave placeholder text in
      // the editor and the send control disabled. Never press Enter to type lines.
      await editor.click(action);
      if (composer) await composer.watch(editor, question);
      else await editor.press('ControlOrMeta+a', action);
      await page.keyboard.insertText(question);
    } else {
      await editor.fill(question, action);
    }
    const inputText = () => textarea ? editor.inputValue(action) : editor.innerText(action);
    await waitUntil(signal, async () => normalize(await inputText()) === normalize(question));
    const send = visible(page, ui.send);
    await send.click({ ...action, trial: true });
    if (await needsLogin(platform, page)) return gate();
    // Hydration may restore an earlier conversation after newChat() returned.
    // Never append a question to restored history, even for identical prompts.
    const fresh = platform === 'qwen' ? await freshQwenChat(page, turn.previousAddress)
      : !await visible(page, [ui.user, ui.assistant].join(', ')).isVisible();
    if (!fresh) return failure('new_chat_failed');
    if (composer && !await composer.arm()) return failure('native_conflict');
    signal.throwIfAborted();
    // A click whose acknowledgement is lost must never be reissued.
    sent = true;
    stage = 'send_uncertain';
    try {
      beforeClick?.(turn);
      await send.click(action);
    } finally {
      await composer?.disarm();
    }
  } catch {
    if (!signal.aborted && await needsLogin(platform, page).catch(() => false)) return gate();
    return signal.aborted ? failure('timeout', 'partial') : failure(stage);
  }
  return readWebAnswer(platform, page, question, signal, turn);
}

type AnswerSnapshot = {
  text: string;
  complete: boolean;
  generating?: boolean;
  interrupted?: boolean;
  reference?: string;
};

function snapshot(platform: WebPlatform, page: Page, turn: Locator): Promise<AnswerSnapshot | null> {
  if (platform === 'qwen') return readQwenAnswer(turn);
  if (platform === 'yuanbao') return readYuanbaoAnswer(page, turn);
  return readDoubaoAnswer(page, turn);
}

// Resume enters here directly. Do not navigate, touch the composer or retry a
// send, even if the platform never acknowledged the first click.
export async function readWebAnswer(
  platform: WebPlatform, page: Page, question: string, signal: AbortSignal, binding: WebTurn,
): Promise<Outcome> {
  const ui = selectors[platform];
  let answer = '';
  let qwenState = 'awaiting_turn';
  const drawer = { owned: false };
  const gate = () => {
    notePause(platform, binding, page);
    return { ...failure('login_after_send', 'needs_login'), answer };
  };
  const pause = () => {
    notePause(platform, binding, page);
    return { ...failure('manual_control_after_send', 'partial'), answer };
  };
  try {
    const checkAt = Date.now() + 18_000;
    let checked = false;
    let markedSince = 0;
    while (!signal.aborted) {
      if (binding.pause) return pause();
      if (await needsLogin(platform, page)) return gate();
      if (binding.isCurrent && !await binding.isCurrent()) return failure('native_mismatch');
      const path = conversationPath(page);
      const turn = await currentTurn(platform, page, question, binding.qwen);
      if (binding.qwen && turn !== binding.qwen) {
        answer = '';
        markedSince = 0;
      }
      // Do not pair a pre-navigation DOM snapshot with a post-navigation URL.
      if (path !== conversationPath(page)) { markedSince = 0; continue; }
      const state = await observeConversation(platform, binding, path, turn);
      if (state === 'lost') return failure('continuation_lost');
      if (state === 'waiting') {
        answer = '';
        markedSince = 0;
        await delay(250, undefined, { signal });
        continue;
      }
      if (!checked && !answer && Date.now() >= checkAt) {
        // Report selector drift once, without logging any text, URL, ID or browser state.
        checked = true;
        const found = await Promise.all([ui.user, ui.assistant, ui.body, ui.done]
          .map(css => visible(page, css).isVisible().catch(() => false)));
        console.info('web_waiting', platform, { matched: !!turn, user: found[0], assistant: found[1], body: found[2], done: found[3] });
      }
      if (turn && await turn.isVisible()) {
        if (binding.onBound) {
          if (platform === 'doubao' && await page.locator(doubao.user).filter({visible:true}).evaluateAll(nodes =>
            nodes.filter(el => !nodes.some(other => other !== el && other.contains(el))).length !== 1))
            return failure('continuation_lost');
          // Yuanbao adds trace identifiers after the first render. Its stable
          // identity is the first question/answer pair in the fresh thread.
          if (platform === 'yuanbao' && (await page.locator('.agent-chat__list__item--human').filter({visible:true}).count() > 1 ||
              await page.locator('.agent-chat__list__item--ai').filter({visible:true}).count() > 1))
            return failure('continuation_lost');
          const message = platform === 'doubao'
            ? await turn.evaluate(el => el.closest('[data-message-id]')?.getAttribute('data-message-id') ?? '') : '';
          if (path !== conversationPath(page)) continue;
          binding.onBound(path, message);
        }
        // A long Qwen answer can unmount its user bubble. Only retain its
        // per-turn locator after the draft stage.
        if (platform === 'qwen') binding.qwen = turn;
        // Read the final text *after* the marker. A stream can finish between
        // Playwright calls and the previous poll can still hold a partial answer.
        const reading = await snapshot(platform, page, turn);
        const current = reading?.text ?? '';
        if (platform === 'qwen' && reading) {
          if (reading.interrupted) {
            if (binding.pause) return pause();
            if (await needsLogin(platform, page)) return gate();
            notePause(platform, binding, page);
            return { ...failure('qwen_retry_required', 'partial'), answer: current };
          }
          qwenState = !current ? 'empty_body' : reading.generating ? 'generating'
            : reading.complete ? 'settling' : 'awaiting_toolbar';
        }
        // A feedback bar can precede the final chunk. Require consecutive stable reads.
        markedSince = reading?.complete && current && current === answer ? markedSince || Date.now() : 0;
        const done = !!markedSince && Date.now() - markedSince >= (platform === 'qwen' ? 1000 : 500);
        if (current) answer = current;
        if (done && current) {
          // The source toolbar may be mounted just after the feedback controls.
          await delay(300, undefined, { signal });
          if (binding.pause) return pause();
          if (await needsLogin(platform, page)) return gate();
          if (path !== conversationPath(page)) { markedSince = 0; continue; }
          const search = await extractSearch(platform, page, turn, signal, 1200, binding.diagnostics, drawer).catch(() => null);
          signal.throwIfAborted();
          if (await needsLogin(platform, page)) return gate();
          // A disappearing search control can coincide with replacement of the
          // preamble. Re-read even if opening the sources failed.
          if (binding.pause) return pause();
          const confirmed = platform === 'qwen' ? turn : await currentTurn(platform, page, question);
          const latest = confirmed && await snapshot(platform, page, confirmed);
          if (!latest?.complete || latest.text !== current || latest.reference !== reading?.reference) {
            markedSince = 0;
            if (latest?.text) answer = latest.text;
            continue;
          }
          if (path !== conversationPath(page)) { markedSince = 0; continue; }
          const completed = { ...failure('source_panel_unavailable', 'completed'), answer };
          binding.onAnswer?.(answer);
          if (!search) return completed;
          return { ...completed, ...search, error: search.search_status === 'failed' ? 'search_failed' : null };
        }
      } else {
        markedSince = 0;
      }
      await delay(250, undefined, { signal });
    }
  } catch {
    if (!signal.aborted && await needsLogin(platform, page).catch(() => false)) return gate();
  }
  if (platform === 'qwen') {
    console.info('qwen_incomplete', { state: qwenState, timeout: signal.aborted, hasText: !!answer });
  }
  return { ...failure(signal.aborted ? 'timeout' : 'answer_interrupted', signal.aborted || answer ? 'partial' : 'failed'), answer };
}
