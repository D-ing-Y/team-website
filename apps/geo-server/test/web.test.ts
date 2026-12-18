import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { askWeb, isReady, needsLogin } from '../../../packages/shared/web/index.js';
import { extractSearch } from '../../../packages/shared/web/sources.js';
import { loadChatPage, qwen, yuanbao } from '../../../packages/shared/testing/web-pages.js';

let browser: Browser;
const headless = process.env.TEST_HEADED !== '1';
before(async () => { browser = await chromium.launch({ headless }); });
after(async () => { await browser?.close(); });

// Everything here is local. Each fixture supplies rendered HTML, never private HTTP calls.
async function fixture(html: string, run: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ offline: true });
  try {
    await loadChatPage(page, html);
    await run(page);
  } finally {
    await page.context().close();
  }
}

test('千问切换至快速模式，关联当前 turn 和 req_id，重复提问各发一次', async () => {
  await fixture(qwen, async page => {
    assert.equal(await isReady('qwen', page), true);
    const question = '原问题 “测试” <原文>';
    for (const n of [1, 2]) {
      const result = await askWeb('qwen', page, question, AbortSignal.timeout(7000));
      assert.equal(result.answer_status, 'completed', JSON.stringify(result));
      assert.equal(result.answer, '回答 ' + n);
      assert.equal(result.search_evidence, 'source_panel');
      assert.deepEqual(result.sources, [{ title: '来源', site: 'current.example', url: 'https://current.example/' }]);
      assert.equal(await page.locator('#mode').getAttribute('aria-label'), '快速');
      assert.equal(await page.locator('body').getAttribute('data-prompt'), question);
      assert.equal(await page.locator('body').getAttribute('data-sent'), String(n));
    }
  });
});

test('千问未出现回答完成控件时，超时只保留片段', async () => {
  await fixture(qwen, async page => {
    await page.evaluate(() => { document.body.dataset.interrupt = 'yes'; });
    const abort = new AbortController();
    const result = askWeb('qwen', page, '原问题', abort.signal);
    await page.getByText('生成中').waitFor({ timeout: 5000 });
    await page.waitForTimeout(500);
    abort.abort();
    assert.deepEqual(await result, {
      answer_status: 'partial', search_status: 'unverified', search_evidence: null,
      answer: '生成中', sources: [], error: 'timeout',
    });
  });
});

test('只采信本轮平台控件上的搜索完成或失败状态', async () => {
  const html = `<main><div data-card_name="bar_workflow">已完成搜索</div>
    <div class="qk-markdown">搜索完成</div></main>`;
  await fixture(html, async page => {
    const read = () => extractSearch('qwen', page, page.locator('main'), AbortSignal.timeout(1000));
    assert.deepEqual(await read(), { search_status: 'verified', search_evidence: 'search_completed', sources: [] });
    await page.locator('[data-card_name]').evaluate(el => { el.textContent = '联网搜索失败'; });
    assert.equal((await read()).search_status, 'failed');
    await page.locator('[data-card_name]').evaluate(el => el.remove());
    assert.equal((await read()).search_status, 'unverified');
  });
});

test('元宝开启联网和正文中出现链接都不能证明实际搜索', async () => {
  await fixture(yuanbao, async page => {
    const result = await askWeb('yuanbao', page, '登录', AbortSignal.timeout(6000));
    assert.equal(result.answer_status, 'completed', JSON.stringify(result));
    assert.equal(result.search_status, 'unverified');
    assert.deepEqual(result.sources, []);
    assert.equal(await page.locator('[dt-button-id=deep_think]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('[dt-button-id=internet_search]').getAttribute('dt-internet-search'), 'openInternetSearch');
  });
});

test('元宝读取当前回答来源面板并验证快速回答菜单', async () => {
  const menu = `<button data-thinking-mode-switcher-trigger="true" onclick="quick.hidden=false">模式</button>
    <button hidden id="quick" role="menuitemradio" aria-checked="false" onclick="this.setAttribute('aria-checked','true')">快速回答</button>`;
  await fixture(yuanbao + menu, async page => {
    await page.evaluate(() => { document.body.dataset.sources = 'yes'; });
    const result = await askWeb('yuanbao', page, '问题', AbortSignal.timeout(6000));
    assert.equal(result.search_status, 'verified', JSON.stringify(result));
    assert.equal(result.search_evidence, 'source_panel');
    assert.equal(await page.locator('#quick').getAttribute('aria-checked'), 'true');
    assert.deepEqual(result.sources, [{ title: '标题', site: '网站名', url: 'https://brand.example/foo' }]);
  });
});

test('千问出现验证时不发送，元宝发送后遇登录失效不会重发', async () => {
  await fixture(qwen + '<div>请拖动下方滑块完成验证</div>', async page => {
    assert.equal(await needsLogin('qwen', page), true);
    assert.equal(await isReady('qwen', page), false);
    const result = await askWeb('qwen', page, '问题', AbortSignal.timeout(5000));
    assert.equal(result.answer_status, 'needs_login');
    assert.equal(result.error, 'needs_login');
    assert.equal(await page.locator('body').getAttribute('data-sent'), null);
  });
  await fixture(yuanbao, async page => {
    await page.evaluate(() => { document.body.dataset.login = 'yes'; });
    const result = await askWeb('yuanbao', page, '问题', AbortSignal.timeout(5000));
    assert.equal(result.answer_status, 'needs_login');
    assert.equal(result.error, 'login_after_send');
    assert.equal(await page.locator('body').getAttribute('data-sent'), '1');
  });
});

test('离线 Chromium 重启后读取专用目录的模拟会话，两个目录互不共享', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'geo-qa-fixture-'));
  const url = 'https://profile.invalid/';
  try {
    for (const [profile, expected] of [['qwen', null], ['yuanbao', null], ['qwen', 'ready']] as const) {
      const context = await chromium.launchPersistentContext(join(dir, profile), { offline: true, headless });
      try {
        await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<p>fixture</p>' }));
        const page = await context.newPage();
        await page.goto(url);
        assert.equal(await page.evaluate(() => localStorage.getItem('fixture')), expected);
        await page.evaluate(() => localStorage.setItem('fixture', 'ready'));
      } finally {
        await context.close();
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('千问推广遮罩下仍识别未登录，登录后仅关闭推广并保持多行输入', async () => {
  const overlay = `<div role="dialog" data-promotion-popup-id="promo"
    style="position:fixed;inset:0;background:white;z-index:100">
    <button aria-label="关闭" onclick="this.parentElement.remove()">关闭</button></div>`;
  await fixture(qwen + '<button id="guest" aria-hidden="true">登录</button>' + overlay, async page => {
    assert.equal(await needsLogin('qwen', page), true);
    await page.locator('#guest').evaluate(el => el.remove());
    const question = '第一行\n第二行';
    const result = await askWeb('qwen', page, question, AbortSignal.timeout(7000));
    assert.equal(result.answer_status, 'completed', JSON.stringify(result));
    assert.equal(await page.locator('body').getAttribute('data-prompt'), question);
    assert.equal(await page.locator('body').getAttribute('data-sent'), '1');
  });
});

function withQwenToolbar(html: string) {
  return qwen.replace(/<button id="mode"[^]*?<\/button>\s*<button id="quick"[^]*?<\/button>/,
    '<button aria-haspopup="menu" aria-label="更多">更多</button>' + html);
}

for (const active of [false, true]) {
  test('千问独立思考开关' + (active ? '开启时只切换一次并等候更新' : '关闭时保持原模式') + '，原题仅发送一次', async () => {
    const toolbar = '<header id="badge">' + (active ? 'Qwen-思考研究' : 'Qwen-快速') + '</header>' +
      '<button id="switcher" aria-label="思考研究" aria-pressed="' + active + '" ' +
      `onclick="this.dataset.clicks=Number(this.dataset.clicks || 0)+1;
      setTimeout(()=>{this.setAttribute('aria-pressed','false');badge.textContent='Qwen-快速'},220)">思考研究</button>`;
    await fixture(withQwenToolbar(toolbar), async page => {
      const result = await askWeb('qwen', page, '问题', AbortSignal.timeout(7500));
      assert.equal(result.answer_status, 'completed', result.error ?? '');
      assert.equal(await page.locator('#switcher').getAttribute('data-clicks'), active ? '1' : null);
      assert.equal(await page.locator('#switcher').getAttribute('aria-pressed'), 'false');
      assert.equal(await page.locator('body').getAttribute('data-sent'), '1');
      assert.equal(await page.locator('body').getAttribute('data-prompt'), '问题');
    });
  });
}

for (const [error, toolbar] of [
  ['qwen_mode_unknown', '<aside>Qwen-快速</aside>'],
  ['qwen_mode_conflict', '<header>Qwen-思考研究</header><button aria-label="思考研究" aria-pressed="false">思考研究</button>'],
  ['qwen_mode_switch_failed', '<button aria-label="思考研究" aria-pressed="true">思考研究</button>'],
]) {
  test('千问模式异常 ' + error + ' 时定位失败原因且不发送', async () => {
    await fixture(withQwenToolbar(toolbar), async page => {
      const result = await askWeb('qwen', page, '问题', AbortSignal.timeout(8000));
      assert.equal(result.answer_status, 'failed');
      assert.equal(result.error, error);
      assert.equal(await page.locator('body').getAttribute('data-sent'), null);
    });
  });
}

test('千问同页新建后旧来源回弹或出现验证，均不发送新题', async () => {
  await fixture(qwen, async page => {
    await page.evaluate(() => {
      document.querySelector('[data-slate-editor]')!.addEventListener('input', () => {
        document.querySelector('#panel')!.removeAttribute('hidden');
      });
    });
    const stale = await askWeb('qwen', page, '虚构展馆', AbortSignal.timeout(7500));
    assert.equal(stale.error, 'new_chat_failed');
    assert.equal(await page.locator('body').getAttribute('data-sent'), null);
    await page.evaluate(() => {
      document.querySelector('#qwen-new')!.addEventListener('click', () => {
        document.body.insertAdjacentHTML('beforeend', '<section role="dialog">模拟人工安全验证</section>');
      });
    });
    const gated = await askWeb('qwen', page, '下一题', AbortSignal.timeout(7500));
    assert.equal(gated.error, 'needs_login');
    assert.equal(await page.locator('[data-slate-editor]').innerText(), '');
    assert.equal(await page.locator('body').getAttribute('data-sent'), null);
  });
});
