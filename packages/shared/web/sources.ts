import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import type { Outcome, Source, WebPlatform } from '../../contracts/types.js';
import { activeQwen } from './qwen-answer.js';
import { doubao, qwen, selectors, yuanbao } from './selectors.js';

type Search = Pick<Outcome, 'sources' | 'search_status' | 'search_evidence'>;
const completed = /^(?:已完成(?:联网)?搜索|(?:已)?(?:联网)?搜索完成|已(?:联网)?搜索\s*[1-9]\d*\s*[个篇条份]|[1-9]\d*\s*[篇条]来源)/;
const doubaoSummary = /^\s*(?:已)?搜索(?:了)?\s*[1-9]\d*\s*个关键词\s*[,，、]\s*参考(?:了)?\s*([1-9]\d*)\s*篇资料\s*$/;

// Only consume cards from the platform's panel. An URL printed by the model
// in the answer is neither proof of search nor a request for us to fetch it.
function add(items: Map<string, Source>, url: unknown, title: unknown, site?: unknown) {
  if (typeof url !== 'string' || !URL.canParse(url)) return;
  const parsed = new URL(url);
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return;
  if (items.has(parsed.href)) return;
  items.set(parsed.href, {
    url: url.trim(),
    title: typeof title === 'string' ? title.trim() : '',
    site: typeof site === 'string' && site.trim() ? site.trim() : parsed.hostname,
  });
}

type Diagnostics = Record<string, string | number | boolean | null>;

async function readCards(platform: WebPlatform, panel: Locator, reqId: string, inline: boolean, stats: Diagnostics) {
  const items = new Map<string, Source>();
  if (platform === 'doubao') {
    const cards = await panel.locator(inline ? doubao.toolLinks : doubao.cards).filter({ visible: true })
      .evaluateAll((nodes, { id, body, inline }) => nodes.flatMap(node => {
        const owner = node.closest('[data-message-id]')?.getAttribute('data-message-id');
        if (owner && id && owner !== id) return [];
        if (node.closest('nav, [data-testid="flow_chat_sidebar"], ' + body)) return [];
        // Inline cards have a separate "1." index before the article label.
        const label = inline ? node.querySelector(':scope > span + div')?.textContent : null;
        return [{
          url: node.getAttribute('href') || node.getAttribute('data-url'),
          title: label || node.querySelector('[data-testid*="title"], [class*="title"]')?.textContent
            || node.getAttribute('title') || (node as HTMLElement).innerText.split('\n')[0],
          site: node.querySelector('[data-testid*="site"], [class*="site-name"]')?.textContent,
        }];
      }), { id: reqId, body: doubao.body, inline });
    stats.cards = cards.length;
    for (const card of cards) add(items, card.url, card.title, card.site);
  } else if (platform === 'qwen') {
    const cards = await panel.locator(qwen.cards + activeQwen).filter({ visible: true })
      .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-click-extra')));
    for (const raw of cards) {
      if (!raw) continue;
      try {
        const data = JSON.parse(raw);
        // Qianwen can keep another turn's cards in the right-hand panel.
        if (reqId && String(data?.req_id ?? '') === reqId) {
          add(items, data.ref_url || data.url, data.title, data.site || data.site_name);
        }
      } catch { /* Ignore malformed cards without dropping valid neighbours. */ }
    }
  } else {
    const cards = await panel.locator(yuanbao.cards).filter({ visible: true })
      .evaluateAll((nodes, ui) => nodes.map(node => ({
        url: node.querySelector(ui.card)?.getAttribute('data-url') ?? node.getAttribute('dt-ext6'),
        plugin: !!node.querySelector('.hyc-common-markdown__ref_card--disable .hyc-common-markdown__ref_card-tags-plugin'),
        title: node.querySelector(ui.title)?.textContent,
        site: node.querySelector(ui.site)?.textContent,
      })), yuanbao);
    stats.cards = cards.length;
    stats.plugins = cards.filter(card => card.plugin && !card.url).length;
    stats.missingUrl = cards.filter(card => !card.plugin && !card.url).length;
    for (const card of cards) add(items, card.url, card.title, card.site);
  }
  stats.unique = items.size;
  return [...items.values()];
}


// A matching phrase or link inside a generated answer is never platform evidence.
const outsideQwen = ':not(:is(' + qwen.body + '), :is(' + qwen.body + ') *)';
const outsideAnswer = outsideQwen + ':not(.hyc-content-md, .hyc-content-md *, .hyc-content-md-done, .hyc-content-md-done *)';

export async function extractSearch(
  platform: WebPlatform, page: Page, turn: Locator, signal: AbortSignal, entryWaitMs = 0,
  stats: Diagnostics = {},
  drawer = { owned:false },
): Promise<Search> {
  Object.assign(stats, { declared: null, cards: 0, unique: 0, readFailed: false });
  const ui = selectors[platform];
  const isDoubao = platform === 'doubao';
  const outside = platform === 'qwen' ? outsideAnswer + activeQwen : isDoubao ? ':not(' + doubao.body + ', ' + doubao.body + ' *)' : outsideAnswer;
  let panel = page.locator(ui.panel + outside).filter({ visible: true }).first();
  const workflow = turn.locator(doubao.workflow + outside + ':not(a[href], a[href] *)')
    .filter({ hasText: doubaoSummary, visible: true }).first();
  let inlineCount = 0;
  let status = turn.locator(':is(' + ui.search + ')' + outside).filter({ visible: true });
  if (isDoubao) {
    // Only a platform control outside Markdown can open a reference drawer. Never
    // navigate to a URL from the answer or to the individual publisher's site.
    const count = turn.getByText(/^(?:参考(?:了)?\s*\d+\s*(?:篇|条|个|份)\s*(?:资料|网页|来源)|参考资料(?:\s*[（(]?\d+[）)]?)?|\d+\s*(?:篇|条|个)\s*(?:参考资料|来源))$/);
    status = status.or(count).and(turn.locator(outside + ':not(a[href], a[href] *)')).filter({ visible: true });
  }
  const result: Search = { sources: [], search_status: 'unverified', search_evidence: null };
  const until = Date.now() + entryWaitMs;
  let reqId = '';
  let trigger = status.first();
  let opened = false;
  const closeDrawer = async () => {
    const close = panel.locator('.agent-dialogue-references__close button').filter({visible:true});
    if (await close.count() !== 1) return false;
    signal.throwIfAborted();
    await close.click({ timeout: 1200 });
    await panel.waitFor({state:'hidden',timeout:1800});
    return true;
  };

  try {
    // The toolbar and the drawer are mounted independently. Poll only the current
    // turn, preserving a completion signal even if its control is later replaced.
    for (;;) {
      signal.throwIfAborted();
      const labels = await status.allInnerTexts();
      if (labels.some(label => /^(?:联网)?搜索失败/.test(label.trim()))) {
        return { sources: [], search_status: 'failed', search_evidence: null };
      }
      if (labels.some(label => completed.test(label.trim()) ||
          (isDoubao && /^已(?:联网)?搜索(?:了)?\s*[1-9]\d*\s*(?:个|篇|条|份)\s*(?:网页|资料|来源)/.test(label.trim())))) {
        result.search_status = 'verified';
        result.search_evidence = 'search_completed';
      }
      if (platform === 'qwen') {
        const anchor = turn.locator(qwen.reference + outside).filter({ visible: true }).last();
        reqId = await anchor.evaluateAll(([el]) => el?.id.slice('reference-link-anchor-'.length) ?? '');
        if (reqId) {
          const count = turn.getByText(/^\s*\d+\s*[篇条]来源\s*$/).and(turn.locator(outside))
            .filter({ visible: true }).first();
          trigger = await count.isVisible() ? count : anchor;
          if (await trigger.isVisible() || await panel.isVisible()) break;
        }
      } else if (isDoubao) {
        // Current Doubao expands the search history inside this message, not in
        // the legacy drawer. The reported total can exceed the public links.
        const [summary] = await workflow.allInnerTexts();
        inlineCount = Number(summary?.match(doubaoSummary)?.[1] ?? 0);
        if (inlineCount) {
          stats.declared = inlineCount;
          stats.keywords = Number(summary.match(/(\d+)\s*个关键词/)?.[1] ?? 0);
          result.search_status = 'verified';
          result.search_evidence = 'search_completed';
          trigger = workflow;
          panel = turn;
          reqId = await turn.getAttribute('data-message-id', { timeout: 500 }) ?? '';
          break;
        }
        trigger = status.filter({ hasText: /参考|来源|引用/ }).first();
        if (await trigger.isVisible()) {
          stats.declared = Number((await trigger.innerText({timeout:500})).match(/\d+/)?.[0]) || null;
          reqId = await turn.getAttribute('data-message-id', { timeout: 500 }) ?? '';
          // A global drawer already on screen may be unrelated to this turn.
          if (await panel.isVisible()) {
            const controls = await trigger.getAttribute('aria-controls');
            const owned = !!controls && controls === await panel.getAttribute('id');
            if (!owned && (!reqId || reqId !== await panel.getAttribute('data-message-id'))) return result;
          }
          break;
        }
      } else if (await trigger.isVisible()) {
        const label = await trigger.getAttribute('aria-label', {timeout:500});
        stats.declared = Number(label?.match(/引用\s*(\d+)\s*篇/)?.[1]) || null;
        // The drawer is a portal. A previously open drawer has no proven owner.
        if (await status.count() !== 1 || (!drawer.owned && await panel.isVisible() && !await closeDrawer())) {
          stats.readFailed = true;
          return result;
        }
        break;
      }
      const remaining = until - Date.now();
      if (remaining <= 0) return result;
      await delay(Math.min(150, remaining), undefined, { signal });
    }

    const inline = inlineCount > 0;
    const existing = platform === 'yuanbao' ? [] : await readCards(platform, panel, reqId, inline, stats);
    if (existing.length) {
      result.sources = existing;
      result.search_status = 'verified';
      result.search_evidence = 'source_panel';
      if (!inline || existing.length >= inlineCount) return result;
    }
    const expanded = inline && await turn.locator(doubao.toolLinks + outside).filter({ visible: true }).count() > 0;
    if (inline ? !expanded : platform === 'qwen' || !await panel.isVisible()) {
      if (!await trigger.isVisible()) return result;
      signal.throwIfAborted();
      await trigger.click({ timeout: 2000 });
      opened = true;
      if (platform === 'yuanbao') drawer.owned = true;
    }
    // The drawer can mount before cards are populated.
    const deadline = Date.now() + 4000;
    let previous: Source[] = [];
    while (Date.now() < deadline) {
      await delay(200, undefined, { signal });
      const sources = await readCards(platform, panel, reqId, inline, stats);
      if (platform === 'yuanbao' && stats.declared && Number(stats.cards) > Number(stats.declared)) {
        stats.readFailed = true;
        return { sources: [], search_status: 'unverified', search_evidence: null };
      }
      if (sources.length) {
        result.sources = sources;
        result.search_status = 'verified';
        result.search_evidence = 'source_panel';
        if (inline ? sources.length >= inlineCount
          : stats.declared ? Number(stats.cards) >= Number(stats.declared) && !stats.missingUrl
          : sources.length === previous.length && sources.every((s, i) => s.url === previous[i].url)) break;
        previous = sources;
      }
    }
  } catch (error) {
    stats.readFailed = true;
    // A failed drawer click cannot invalidate an observed search. Cancellation
    // still belongs to the caller, as do errors with no evidence to preserve.
    if (signal.aborted || result.search_status !== 'verified') throw error;
  } finally {
    if (platform === 'yuanbao' && opened && !signal.aborted && await panel.isVisible().catch(() => false))
      drawer.owned = !await closeDrawer().catch(() => { stats.closeFailed = true; return false; });
    if (opened && !stats.cards) stats.readFailed = true;
    if (stats.declared) stats.gap = Number(stats.declared) - Number(stats.cards);
  }
  return result;
}
