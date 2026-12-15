import { readYuanbaoAnswer } from './yuanbao-answer.js';
import { ensureQwenQuick } from './qwen-mode.js';
import { enableInternet } from './yuanbao-search.js';
import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import { failure, type Outcome, type WebPlatform } from '../types.js';
import { doubao, qwen, selectors, yuanbao } from './selectors.js';
import { extractSearch } from './sources.js';

const action = { timeout: 3000 };
const visible = (page: Page, css: string) => page.locator(css).filter({ visible: true }).first();
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

export async function needsLogin(platform: WebPlatform, page: Page): Promise<boolean> {
  const ui = selectors[platform];
  if (await visible(page, ui.login).isVisible()) return true;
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
  const ui = selectors[platform];
  if (platform === 'qwen') {
    // Close only the product's known promotion, never a login/verification dialog.
    const promotion = page.locator(qwen.promotion).first();
    await page.addLocatorHandler(promotion, async dialog => {
      await dialog.getByRole('button', { name: '关闭', exact: true }).click(action);
    }, { times: 1 });
  }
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

async function currentTurn(platform: WebPlatform, page: Page, question: string): Promise<Locator | null> {
  const ui = selectors[platform];
  const user = visible(page, ui.user);
  if (!await user.isVisible()) return null;
  const wrapper = user.locator(ui.prompt).first();
  const text = await (await wrapper.isVisible() ? wrapper : user).innerText(action);
  if (normalize(text) !== normalize(question)) return null;
  if (platform === 'qwen') {
    const id = await user.getAttribute('data-chat-question-wrap', action);
    if (!id) return null;
    return visible(page, '[data-chat-answers-wrap=' + JSON.stringify(id) + ']');
  }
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
  platform: WebPlatform, page: Page, question: string, signal: AbortSignal,
): Promise<Outcome> {
  const ui = selectors[platform];
  let sent = false;
  let answer = '';
  let stage = 'new_chat_failed';
  const gate = () => ({ ...failure(sent ? 'login_after_send' : 'needs_login', 'needs_login'), answer });
  try {
    signal.throwIfAborted();
    if (await needsLogin(platform, page)) return gate();
    await newChat(platform, page, signal);
    if (platform === 'qwen') {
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
    if (platform === 'qwen' || (platform === 'doubao' && !textarea)) {
      // Slate and ProseMirror must receive the input event. fill() can leave placeholder text in
      // the editor and the send control disabled. Never press Enter to type lines.
      await editor.click(action);
      await editor.press('ControlOrMeta+a', action);
      await page.keyboard.insertText(question);
    } else {
      await editor.fill(question, action);
    }
    const inputText = () => textarea ? editor.inputValue(action) : editor.innerText(action);
    await waitUntil(signal, async () => normalize(await inputText()) === normalize(question));
    const send = visible(page, ui.send);
    await send.click({ ...action, trial: true });
    if (await needsLogin(platform, page)) return gate();
    signal.throwIfAborted();
    // A click whose acknowledgement is lost must never be reissued.
    sent = true;
    stage = 'send_uncertain';
    await send.click(action);

    stage = 'answer_interrupted';
    const checkAt = Date.now() + 18_000;
    let checked = false;
    let markedSince = 0;
    while (!signal.aborted) {
      if (await needsLogin(platform, page)) return gate();
      const turn = await currentTurn(platform, page, question);
      if (!checked && !answer && Date.now() >= checkAt) {
        // Report selector drift once, without logging any text, URL, ID or browser state.
        checked = true;
        const found = await Promise.all([ui.user, ui.assistant, ui.body, ui.done]
          .map(css => visible(page, css).isVisible().catch(() => false)));
        console.info('web_waiting', platform, { matched: !!turn, user: found[0], assistant: found[1], body: found[2], done: found[3] });
      }
      if (turn && await turn.isVisible()) {
        // Read the final text *after* the marker. A stream can finish between
        // Playwright calls and the previous poll can still hold a partial answer.
        let current = '';
        let done = false;
        if (platform === 'yuanbao') {
          const snapshot = await readYuanbaoAnswer(page, turn);
          current = snapshot.text;
          done = snapshot.complete;
        } else {
          done = await turn.locator(ui.done).filter({ visible: true }).count() > 0;
          const bodies = turn.locator(ui.body).filter({ visible: true });
          const body = bodies.last();
          current = platform === 'doubao'
            ? await bodies.evaluateAll(nodes => nodes
              .filter(el => !nodes.some(ancestor => ancestor !== el && ancestor.contains(el)))
              .map(el => (el as HTMLElement).innerText.trim()).filter(Boolean).join('\n\n'))
            : await body.isVisible() ? (await body.innerText(action)).trim() : '';
          if (platform === 'doubao' && await visible(page, doubao.stop).isVisible()) done = false;
        }
        if (platform !== 'qwen') {
          // Even the action bar can appear before the last chunk.
          markedSince = done && current && current === answer ? markedSince || Date.now() : 0;
          done = !!markedSince && Date.now() - markedSince >= 500;
        }
        if (current) answer = current;
        if (done && current) {
          // The source toolbar may be mounted just after the feedback controls.
          await delay(300, undefined, { signal });
          if (await needsLogin(platform, page)) return gate();
          const search = await extractSearch(platform, page, turn, signal, 1200).catch(() => null);
          signal.throwIfAborted();
          if (await needsLogin(platform, page)) return gate();
          // A disappearing search control can coincide with replacement of the
          // preamble. Re-read even if opening the sources failed.
          if (platform === 'yuanbao') {
            const latest = await readYuanbaoAnswer(page, turn);
            if (!latest.complete || latest.text !== current) {
              markedSince = 0;
              if (latest.text) answer = latest.text;
              continue;
            }
          }
          const completed = { ...failure('source_panel_unavailable', 'completed'), answer };
          if (!search) return completed;
          return { ...completed, ...search, error: search.search_status === 'failed' ? 'search_failed' : null };
        }
      }
      await delay(250, undefined, { signal });
    }
  } catch {
    if (!signal.aborted && await needsLogin(platform, page).catch(() => false)) return gate();
  }
  return { ...failure(signal.aborted ? 'timeout' : stage, signal.aborted || answer ? 'partial' : 'failed'), answer };
}
