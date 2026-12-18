import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { askWeb } from '../../../packages/shared/web/index.js';
import { enableInternet } from '../../../packages/shared/web/yuanbao-search.js';
import { loadChatPage, yuanbao } from '../../../packages/shared/testing/web-pages.js';

let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' }); });
after(async () => { await browser?.close(); });

async function fixture(run: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ offline: true });
  try {
    await loadChatPage(page, yuanbao);
    await run(page);
  } finally {
    await page.context().close();
  }
}

for (const withPanel of [false, true]) {
  test('元宝无联网开关，原题只发一次' + (withPanel ? '，本轮来源面板可验证联网' : '，正文含网址也未验证联网'), async () => {
    await fixture(async page => {
      await page.locator('[dt-button-id="internet_search"]').evaluate(el => el.remove());
      if (withPanel) await page.evaluate(() => { document.body.dataset.sources = 'yes'; });
      const question = '今日有什么新闻？';
      const result = await askWeb('yuanbao', page, question, AbortSignal.timeout(6000));
      assert.equal(result.answer_status, 'completed', result.error ?? '');
      assert.equal(result.search_status, withPanel ? 'verified' : 'unverified');
      assert.equal(result.search_evidence, withPanel ? 'source_panel' : null);
      assert.equal(result.sources.length, withPanel ? 1 : 0);
      assert.equal(await page.locator('body').getAttribute('data-sent'), '1');
      assert.equal(await page.locator('.hyc-content-text').innerText(), question);
    });
  });
}

test('元宝自动、已开启、隐藏或状态不明的控件均保持不变', async () => {
  await fixture(async page => {
    for (const attributes of [
      'aria-pressed="true"', 'dt-internet-search="openInternetSearch"', 'class="index_v2_active__abc"',
      'aria-pressed="false" aria-label="自动联网"', 'dt-internet-search="autoInternetSearch"',
      'aria-checked="false" hidden', '',
    ]) {
      await page.setContent(`<button dt-button-id="internet_search" ${attributes} onclick="this.dataset.clicked='yes'">联网</button>`);
      await enableInternet(page, AbortSignal.timeout(1000));
      assert.equal(await page.locator('button').getAttribute('data-clicked'), null, attributes);
    }
  });
});

test('元宝旧版明确关闭时只点击一次并等待开启反馈', async () => {
  await fixture(async page => {
    await page.setContent(`<button dt-button-id="internet_search" dt-internet-search="closeInternetSearch"
      onclick="this.dataset.clicks=Number(this.dataset.clicks || 0) + 1;
      setTimeout(() => this.setAttribute('dt-internet-search','openInternetSearch'), 180)">联网</button>`);
    await enableInternet(page, AbortSignal.timeout(3000));
    assert.equal(await page.locator('button').getAttribute('dt-internet-search'), 'openInternetSearch');
    await enableInternet(page, AbortSignal.timeout(1000));
    assert.equal(await page.locator('button').getAttribute('data-clicks'), '1');
  });
});

test('元宝旧开关明确关闭且未能切换时不重复点击或发送问题', async () => {
  await fixture(async page => {
    const toggle = page.locator('[dt-button-id="internet_search"]');
    await toggle.evaluate(el => {
      el.setAttribute('aria-pressed', 'false');
      el.setAttribute('onclick', 'this.dataset.clicks=Number(this.dataset.clicks || 0) + 1');
    });
    const result = await askWeb('yuanbao', page, '今日新闻', AbortSignal.timeout(7000));
    assert.equal(result.answer_status, 'failed');
    assert.equal(result.error, 'internet_toggle_unavailable');
    assert.equal(await toggle.getAttribute('data-clicks'), '1');
    assert.equal(await page.locator('body').getAttribute('data-sent'), null);
  });
});
