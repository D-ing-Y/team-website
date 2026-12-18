import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { extractSearch } from '../../../packages/shared/web/sources.js';
import type { WebPlatform } from '../../../packages/contracts/types.js';

let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' }); });
after(async () => { await browser?.close(); });

async function read(platform: WebPlatform, html: string, waitMs = 1200) {
  const page = await browser.newPage({ offline: true });
  try {
    await page.setContent(html);
    return await extractSearch(platform, page, page.locator('#turn'), AbortSignal.timeout(6500), waitMs);
  } finally {
    await page.context().close();
  }
}

test('千问来源入口延迟挂载，只返回本轮请求的卡片', async () => {
  const result = await read('qwen', `
    <section id="turn"><button hidden id="reference-link-anchor-this" onclick="panel.hidden = false">1 条来源</button></section>
    <div hidden id="panel" data-testid="qianwen-layout-right-panel">
      <div data-c="refer_panel" data-d="card" data-click-extra='{"req_id":"old","url":"https://old.example/"}'>旧</div>
      <div data-c="refer_panel" data-d="card" data-click-extra='{"req_id":"this","url":"https://new.example/"}'>新</div>
    </div>
    <script>setTimeout(() => document.querySelector('button').hidden = false, 450)</script>`);
  assert.equal(result.search_evidence, 'source_panel');
  assert.deepEqual(result.sources.map(s => s.url), ['https://new.example/']);
});

test('元宝先排除旧侧栏，分别统计插件卡片、显示条数和去重网址', async () => {
  const page = await browser.newPage({offline:true});
  try {
    await page.setContent('<article id="turn"><button class="ToolbarSearchGuid_searchGuidTool" aria-label="引用3篇资料作为参考" ' +
      'onclick="fresh.hidden=false">3</button></article>' +
      '<aside class="agent-dialogue-references"><div class="agent-dialogue-references__close"><button onclick="this.closest(\'aside\').remove()">关闭</button></div>' +
      '<div class="agent-dialogue-references__item" dt-ext6="https://old.example/">旧</div></aside>' +
      '<aside hidden id="fresh" class="agent-dialogue-references">' +
      '<div class="agent-dialogue-references__item" dt-ext6="https://new.example/">新</div>'.repeat(2) +
      '<div class="agent-dialogue-references__item"><div class="hyc-common-markdown__ref_card hyc-common-markdown__ref_card--disable" data-url="">' +
      '<span class="hyc-common-markdown__ref_card-tags-plugin">插件</span></div></div></aside>');
    const stats: Record<string,string | number | boolean | null> = {};
    const result = await extractSearch('yuanbao',page,page.locator('#turn'),AbortSignal.timeout(6500),500,stats);
    assert.deepEqual(result.sources.map(item=>item.url),['https://new.example/']);
    assert.deepEqual([stats.declared,stats.cards,stats.plugins,stats.unique,stats.missingUrl],[3,3,1,1,0]);
  } finally { await page.close(); }
});

test('元宝工具栏出现较晚时仍能打开本轮来源', async () => {
  const result = await read('yuanbao', `
    <section id="turn"><button hidden class="ToolbarSearchGuid_searchGuidTool" onclick="panel.hidden = false">参考资料</button></section>
    <div hidden id="panel" class="agent-dialogue-references">
      <div class="agent-dialogue-references__item" dt-ext6="https://new.example/">新</div>
    </div>
    <script>setTimeout(() => document.querySelector('button').hidden = false, 450)</script>`);
  assert.equal(result.search_evidence, 'source_panel');
  assert.equal(result.sources[0].url, 'https://new.example/');
});

test('有搜索完成标识但来源入口无法点击时保留平台证据', async () => {
  const result = await read('qwen', `
    <section id="turn">
      <span data-card_name="bar_workflow">已完成搜索</span>
      <button disabled id="reference-link-anchor-this">查看来源</button>
    </section>`);
  assert.deepEqual(result, { search_status: 'verified', search_evidence: 'search_completed', sources: [] });
});

test('上一轮搜索完成和本轮正文中的类似标记均不能证明本轮搜索', async () => {
  const html = `
    <div data-card_name="bar_workflow">已完成搜索</div>
    <button class="ToolbarSearchGuid_searchGuidTool">已搜索完成</button>
    <section id="turn">
      <div class="qk-markdown"><span data-card_name="bar_workflow">已完成搜索</span>
        <button id="reference-link-anchor-fake">2 条来源</button></div>
      <div class="hyc-content-md-done"><button class="ToolbarSearchGuid_searchGuidTool">已搜索完成</button></div>
    </section>`;
  for (const platform of ['qwen', 'yuanbao'] as const) {
    const result = await read(platform, html, 100);
    assert.deepEqual(result, { search_status: 'unverified', search_evidence: null, sources: [] });
  }
});
