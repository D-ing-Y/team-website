import type { Locator } from 'playwright';
import type { Source } from '../../../packages/contracts/types.js';
import type { NativeAdapter, NativeContext } from './adapter.js';
import { addSource, collect, state, type ChatUI, type Evidence } from './page-utils.js';

const ui: ChatUI = {
  url: 'https://wenxin.baidu.com/',
  conversation: /^\/search\/\d+\/?$/,
  editor: 'textarea.ci-textarea, #chat-textarea',
  send: '.ci-submit-button:not(.disabled):not([aria-disabled=true])',
  question: '.cs-question-pure-text, .cs-question-container, .cs-query-container',
  answer: '.cs-answer-container',
  done: '.cs-answer-container[data-status=COMPLETE]',
  busy: '[aria-busy=true]',
  body: '.ai-entry-block.ai-markdown .marklang',
  exclude: '[aria-label*="参考文档"], .cosd-citation',
  login: '.tang-pass-login, .chat-aside-login, [data-testid=login-button]',
  avatar: 'img.chat-aside-avatar-content',
  profile: '[data-testid=chat-mode-selector]',
};

// The Windows UI labels both the generic selector and the quick item “对话”.
// The checked menu item's data-chat-mode distinguishes fast from task.
async function fast(ctx: NativeContext, change: boolean) {
  if (ctx.model || (ctx.mode && !['quick', 'fast', '快速'].includes(ctx.mode))) return false;
  if (ctx.resume && ctx.mode !== 'fast') return false;
  const { page, signal } = ctx;
  const button = page.locator(ui.profile).filter({ visible: true });
  const options = page.locator('[role=menuitemradio][data-chat-mode]:visible');
  const quick = options.and(page.locator('[data-chat-mode=fast]'));
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      if (!await options.count()) await button.click({ timeout: 2000 });
      await quick.waitFor({ timeout: 2000 });
      const checked = options.and(page.locator('[aria-checked=true]'));
      if (await checked.count() !== 1) return false;
      const selected = await checked.getAttribute('data-chat-mode');
      if (selected === 'fast') {
        ctx.mode = 'fast';
        return true;
      }
      if (!change || selected !== 'task' || attempt) return false;
      signal.throwIfAborted();
      await quick.click({ timeout: 2000 });
    }
  } catch {
    signal.throwIfAborted();
    return false;
  } finally {
    if (!signal.aborted && await options.count()) {
      await button.click({ timeout: 1500 });
      await options.first().waitFor({ state: 'hidden', timeout: 1500 });
    }
  }
  return false;
}

async function evidence(root: Locator): Promise<Evidence> {
  const cards = await root.locator('li').evaluateAll(items => items.filter(li =>
    li.hasAttribute('data-long-press-ext-info') || li.matches('[class*="_reference-item_"]') ||
    (!li.closest('.marklang') && (li.parentElement?.querySelector('li[data-long-press-ext-info]') ||
      li.closest('[class*=source], [class*=reference], [class*=ref-list]')))
  ).map(li => ({
    value: li.getAttribute('data-long-press-ext-info'),
    tags: [...li.querySelectorAll('span[class*="_tag_"]')].map(t => t.textContent?.trim()).filter(Boolean),
  })));
  const links = new Map<string, Source>();
  const citations = [];
  let missingTitle = 0, missingUrl = 0, missingAttribute = 0, malformed = 0;
  for (const [index, { value, tags }] of cards.entries()) {
    if (value == null) { missingAttribute++; continue; }
    let card;
    try { card = JSON.parse(value); } catch { malformed++; continue; }
    if (!card || typeof card !== 'object' || Array.isArray(card)) { malformed++; continue; }
    if (typeof card.linkTitle !== 'string' || !card.linkTitle.trim()) missingTitle++;
    if (!addSource(links, card.link, card.linkTitle)) { missingUrl++; continue; }
    citations.push({ rank: index + 1, url: card.link.trim(), tags });
  }
  const search = root.locator(
    '.cosd-citation, [aria-label*="参考文档"], [class*="search-summary"], [class*="reference-title"]'
  );
  const label = (await search.allInnerTexts()).join(' ');
  const declared = label.match(/(\d+)\s*(?:篇|条|个|份)\s*(?:来源|资料|参考|网页)/)?.[1];
  return { sources: [...links.values()], citations, diagnostics: {
    searched: cards.length > 0 || await search.count() > 0, declared: declared ? Number(declared) : null,
    cards: cards.length, unique: links.size, missingTitle, missingUrl, missingAttribute, malformed,
    readFailed: !!(missingAttribute || malformed || missingUrl),
  } };
}

export const wenxin: NativeAdapter = {
  url: ui.url,
  state: page => state(page, ui),
  ask: ctx => collect(ctx, ui, change => fast(ctx, change), 'quick_mode_unavailable', evidence),
};
