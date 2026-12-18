import type { Locator, Page } from 'playwright';
import { qwen } from './selectors.js';

// Regeneration can replace both wrappers. A long answer may instead unmount
// only the prompt, in which case the original answer locator remains authoritative.
export const activeQwen = ':not(:is([hidden], [aria-hidden="true"]), :is([hidden], [aria-hidden="true"]) *)';

export async function findQwenTurn(page: Page, question: string, previous?: Locator): Promise<Locator | null> {
  if (previous && await previous.isVisible()) return previous;
  const id = await page.locator(qwen.user + activeQwen).filter({ visible: true }).evaluateAll((users, opts) => {
    if (users.length !== 1) return null;
    const [user] = users;
    const wrapper = user.querySelector<HTMLElement>(opts.prompt);
    const text = (wrapper?.getClientRects().length ? wrapper : user as HTMLElement).innerText;
    if (text.replace(/\s+/g, ' ').trim() !== opts.question) return null;
    return user.getAttribute('data-chat-question-wrap');
  }, { prompt: qwen.prompt, question: question.replace(/\s+/g, ' ').trim() });
  if (!id) return null;
  return page.locator('[data-chat-answers-wrap=' + JSON.stringify(id) + ']' + activeQwen).filter({ visible: true }).first();
}

// Read text, completion controls and generation state in the same DOM snapshot.
// Qwen can replace an entire preview, or split a final answer over multiple cards.
export async function readQwenAnswer(turn: Locator) {
  return turn.evaluateAll(([root], ui) => {
    if (!root) return null;
    const controls = 'button, [role="button"]';
    const local = [...root.querySelectorAll<HTMLElement>([ui.body, ui.done, ui.streaming, ui.reference, controls].join(', '))]
      .filter(el => el.checkVisibility({ checkVisibilityCSS: true }) && el.matches(ui.active));
    // Prefer explicit answer cards. Document previews and suggested follow-ups
    // can render their own Markdown next to the reply. Fallback for flat layouts.
    const blocks = local.filter(el => el.matches(ui.body) && !el.closest(ui.exclude + ', button, [role="button"]'));
    const cards = blocks.filter(el => el.closest('.answer-common-card') && el.innerText.trim());
    const nodes = cards.length ? cards : blocks;
    const roots = nodes.filter(el => !nodes.some(other => other !== el && other.contains(el)));
    const text = roots.map(el => el.innerText.trim()).filter(Boolean).join('\n\n');
    const chrome = local.filter(el => !el.closest(ui.exclude + ', ' + ui.body));
    const toolbar = chrome.some(el => el.matches(ui.done));
    const generating = [...document.querySelectorAll(ui.stop)].some(el => el.checkVisibility({ checkVisibilityCSS: true }) && el.matches(ui.active) &&
      !el.closest(ui.user + ', ' + ui.body + ', ' + ui.panel) &&
      (!el.closest(ui.assistant) || el.closest(ui.assistant) === root)) ||
      root.matches('[aria-busy="true"]') || local.some(el => el.matches(ui.streaming));
    // Observe interruptions only. A normal completed toolbar, Markdown or a
    // hidden older answer must never trigger a retry or an operator alert.
    const interrupted = !generating && (!toolbar || !text) && chrome.some(el => el.matches(controls) &&
      /^(?:重试|重试回答)$/.test((el.innerText || el.getAttribute('aria-label') || '').trim()));
    const reference = local.filter(el => el.matches(ui.reference) && !el.closest(ui.body)).at(-1)?.id;
    return { text, complete: !!text && toolbar && !generating, generating, interrupted, reference };
  }, { active: activeQwen, reference: qwen.reference, body: qwen.body, exclude: qwen.exclude, done: qwen.done, stop: qwen.stop,
    user: qwen.user, assistant: qwen.assistant, panel: qwen.panel, streaming: qwen.streaming });
}
