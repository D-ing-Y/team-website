import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright';
import { yuanbao } from './selectors.js';

// New Yuanbao decides per question. The legacy switch controls availability,
// not whether a search actually happened; only extractSearch supplies evidence.
export async function enableInternet(page: Page, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const toggle = page.locator(yuanbao.internet).filter({ visible: true }).first();
  const state = () => toggle.evaluateAll(([el]) => {
    if (!el) return 'absent';
    const mode = el.getAttribute('dt-internet-search') ?? '';
    const label = [el.textContent, el.getAttribute('aria-label'), el.getAttribute('title')].join(' ');
    if (/auto/i.test(mode) || /自动/.test(label)) return 'auto';
    const flags = [el.getAttribute('aria-pressed'), el.getAttribute('aria-checked')];
    if (mode === 'openInternetSearch' || flags.includes('true') ||
        el.classList.toString().includes('index_v2_active__')) return 'on';
    if (mode === 'closeInternetSearch' || flags.includes('false')) return 'off';
    return 'unknown';
  });

  if (await state() !== 'off') return;
  signal.throwIfAborted();
  await toggle.click({ timeout: 3000 });
  const deadline = Date.now() + 3000;
  do {
    signal.throwIfAborted();
    const current = await state();
    if (current === 'on' || current === 'auto') return;
    await delay(150, undefined, { signal });
  } while (Date.now() < deadline);
  throw new Error('internet_toggle_unavailable');
}
