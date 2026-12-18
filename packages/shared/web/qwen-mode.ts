import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright';
import { qwen } from './selectors.js';

const action = { timeout: 3000 };
type State = 'quick' | 'menu' | 'toggle' | 'unknown' | 'conflict';

// Logged-in accounts can show an independent "思考研究" switch rather than a menu.
// Never use a mention of 快速 in a conversation or a disabled editor as evidence.
async function readMode(page: Page): Promise<State> {
  const menu = page.locator(qwen.mode).filter({ visible: true }).first();
  const toggle = page.locator(qwen.research).filter({ visible: true }).first();
  const [menuValue, pressed] = await Promise.all([
    menu.evaluateAll(([el]) => el?.getAttribute('aria-label')),
    toggle.evaluateAll(([el]) => el?.getAttribute('aria-pressed')),
  ]);
  if (menuValue === '思考研究') return 'menu';
  if (pressed === 'true') return menuValue === '快速' ? 'conflict' : 'toggle';
  if (menuValue !== '快速' && pressed !== 'false') return 'unknown';
  const otherMode = await page.getByText(qwen.researchBadge).filter({ visible: true })
    .evaluateAll((nodes, excluded) => nodes.some(el => !el.closest(excluded)),
      [qwen.editor, qwen.assistant, qwen.user, 'aside', 'nav'].join(', '));
  return otherMode ? 'conflict' : 'quick';
}

export async function ensureQwenQuick(page: Page, signal: AbortSignal) {
  let changed = false;
  let state: State = 'unknown';
  let deadline = Date.now() + 3500;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    state = await readMode(page);
    if (state === 'quick') return;
    if (!changed && (state === 'menu' || state === 'toggle')) {
      changed = true;
      if (state === 'menu') {
        await page.locator(qwen.mode).filter({ visible: true }).first().click(action);
        const options = page.getByText('快速', { exact: true }).filter({ visible: true });
        await options.first().click(action);
      } else {
        await page.locator(qwen.research).filter({ visible: true }).first().click(action);
      }
      deadline = Date.now() + 4000;
    }
    await delay(150, undefined, { signal });
  }
  if (state === 'conflict') return 'qwen_mode_conflict';
  return changed ? 'qwen_mode_switch_failed' : 'qwen_mode_unknown';
}
