import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { askWeb, readWebAnswer, type WebTurn } from '../../../packages/shared/web/index.js';
import { findQwenTurn, readQwenAnswer } from '../../../packages/shared/web/qwen-answer.js';
import { loadChatPage, qwen } from '../../../packages/shared/testing/web-pages.js';

let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' }); });
after(async () => { await browser?.close(); });

async function scenario(run: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ offline: true });
  try {
    await loadChatPage(page, qwen);
    await page.evaluate(() => { document.body.dataset.interrupt = 'yes'; });
    await run(page);
    assert.equal(await page.locator('body').getAttribute('data-sent'), '1');
  } finally {
    await page.context().close();
  }
}

const done = '<div data-answer-feedback-toolbar="true">反馈</div>';
const source = '<button id="reference-link-anchor-now" onclick="panel.hidden=false">1 篇来源</button>';
const request = (page: Page) => askWeb('qwen', page, '模拟月相展板', AbortSignal.timeout(12_000));
const reply = (page: Page) => page.locator('[data-chat-answers-wrap="id-1"]');

test('千问生成中的停止按钮、打印标记或接收卡片均覆盖提前出现的完成栏', async () => {
  const page = await browser.newPage({ offline: true });
  try {
    await page.setContent('<main data-chat-answers-wrap="now"><div class="qk-markdown">临时内容</div>' + done +
      '<div class="answer-receiving-card">生成</div><div class="qk-md-printing-text">打印</div></main>' +
      '<button aria-label="停止回答">停止</button>');
    const read = () => readQwenAnswer(page.locator('main'));
    for (const css of ['button', '.qk-md-printing-text', '.answer-receiving-card']) {
      assert.equal((await read())?.complete, false);
      await page.locator(css).evaluate(n => n.remove());
    }
    assert.equal((await read())?.complete, true);
  } finally { await page.context().close(); }
});

test('千问保持本轮关联，等待问题卡卸载、正文重建和长停顿后出现的尾段', async () => {
  await scenario(async page => {
    const pending = request(page);
    const turn = reply(page);
    await turn.waitFor();
    await turn.evaluate((root, html) => {
      root.insertAdjacentHTML('beforeend', html);
      document.body.insertAdjacentHTML('beforeend', '<button aria-label="停止回答">停止</button>');
    }, done + source);
    await page.waitForTimeout(2300);
    await page.locator('[data-chat-question-wrap]').evaluate(el => el.remove());
    await turn.evaluate(el => el.remove());
    await page.waitForTimeout(400);
    await page.locator('#thread').evaluate((thread, html) => {
      document.querySelector('[aria-label="停止回答"]')!.remove();
      thread.insertAdjacentHTML('beforeend', '<div data-chat-answers-wrap="id-1">' + html + '</div>');
    }, '<div class="qk-markdown-react">最终首段</div><div class="qk-markdown">最终尾段</div>' + source + done);
    const result = await pending;
    assert.equal(result.answer, '最终首段\n\n最终尾段');
    assert.equal(result.answer_status, 'completed');
    assert.equal(result.search_evidence, 'source_panel');
    assert.deepEqual(result.sources.map(s => s.url), ['https://current.example/']);
  });
});

test('千问保留重复段落，只读一次嵌套块，排除思考过程、隐藏段和正文伪造的联网标识', async () => {
  await scenario(async page => {
    const pending = request(page);
    await reply(page).evaluate((el, html) => { el.innerHTML = html; }, `
      <div data-card_name="bar_workflow"><div class="qk-markdown">正在处理</div></div>
      <div class="answer-thinking-card"><div class="qk-markdown">推理</div></div>
      <div class="answer-common-card"><div class="qk-markdown">甲</div>
        <div hidden class="qk-markdown">隐藏</div>
        <div class="qk-markdown"><div class="qk-markdown">乙</div></div></div>
      <div class="answer-common-card"><div class="qk-markdown-react">甲</div>
        <div class="qk-markdown-react"><span data-card_name="bar_workflow">已完成搜索</span></div></div>
      <aside><div class="qk-markdown">文档预览</div></aside>
      <div data-card_name="suggest"><div class="answer-common-card"><div class="qk-markdown">推荐追问</div></div></div>
      <button aria-label="复制回答">复制</button>`);
    const result = await pending;
    assert.equal(result.answer, '甲\n\n乙\n\n甲\n\n已完成搜索');
    assert.equal(result.answer_status, 'completed');
    assert.equal(result.search_status, 'unverified');
  });
});

test('千问打开来源时正文被替换，返回更新后的当前回答', async () => {
  await scenario(async page => {
    const pending = request(page);
    await reply(page).evaluate((el, html) => {
      el.insertAdjacentHTML('beforeend', html);
      el.querySelector('button')!.addEventListener('click', () => {
        el.querySelector('.qk-markdown')!.textContent = '核对后的最终正文';
      });
    }, done + source);
    const result = await pending;
    assert.equal(result.answer, '核对后的最终正文');
    assert.equal(result.search_evidence, 'source_panel');
  });
});

test('千问多个正文块仍在输出时超时，保留本轮片段，禁止计为完成', async () => {
  await scenario(async page => {
    const abort = new AbortController();
    const pending = askWeb('qwen', page, '模拟月相展板', abort.signal);
    await reply(page).evaluate((root, html) => {
      root.innerHTML = html;
      root.setAttribute('aria-busy','true');
    }, '<div class="qk-markdown">开头</div><div class="qk-markdown">未完</div>' + done + source);
    await page.waitForTimeout(1700);
    abort.abort();
    const result = await pending;
    assert.equal(result.answer, '开头\n\n未完');
    assert.equal(result.answer_status, 'partial');
    assert.equal(result.error, 'timeout');
    assert.equal(result.search_status, 'unverified');
  });
});

test('千问超时关闭页面后仅重新检查首页，后续题目可以继续，旧题不重发', {timeout: 26_000}, async t => {
  const { BrowserSession } = await import('../backend/browser.js');
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  t.after(() => context.close());
  const sent: string[] = [];
  await context.exposeFunction('record', (value: string) => { sent.push(value); });
  await context.route('**/*', route => route.fulfill({ contentType:'text/html; charset=utf-8',
    body: qwen + `<script>
      document.querySelector('[aria-label="发送消息"]').addEventListener('click', () => {
        const question = document.querySelector('[contenteditable]').innerText;
        if (question === '旧题') document.body.dataset.interrupt = 'yes';
        window.record(question);
      }, true);
    </script>`,
  }));
  const session = new BrowserSession('qwen', context, 8000, true);
  await session.start();
  const result = await session.ask('旧题');
  assert.equal(result.error, 'timeout');
  assert.equal(result.answer, '生成中');
  assert.equal((await session.userState()).state, 'ready');
  assert.deepEqual(sent, ['旧题']);
  assert.equal((await session.ask('下一题')).answer_status, 'completed');
  assert.deepEqual(sent, ['旧题', '下一题']);
});

test('千问原题出现重试提示即暂停，恢复后只读同一对话重建的题卡与当次来源', async () => {
  await scenario(async page => {
    let binding!: WebTurn;
    const prompt = '模拟月相展板';
    const pending = askWeb('qwen', page, prompt, AbortSignal.timeout(5500), turn => { binding = turn; });
    await reply(page).evaluate(el => el.insertAdjacentHTML('beforeend',
      '<button onclick="document.body.dataset.clicked=1">重试</button>'));
    const first = await pending;
    assert.equal(first.error, 'qwen_retry_required');
    assert.equal(first.search_status, 'unverified');
    assert.equal(await page.locator('body').getAttribute('data-clicked'), null);
    const resume = () => readWebAnswer('qwen', page, prompt, AbortSignal.timeout(6500), binding);
    // Model a platform update while the operator is away. Never interact with a real gate.
    await page.evaluate(html => {
      const old = document.querySelector('[data-chat-answers-wrap="id-1"]')!;
      old.setAttribute('aria-hidden', 'true');
      document.querySelector('[data-chat-question-wrap]')!.setAttribute('data-chat-question-wrap','new');
      old.insertAdjacentHTML('afterend', '<div data-chat-answers-wrap="new">' + html + '</div>');
    }, '<div class="qk-markdown">恢复后的回答<button>重试</button></div>' + source + done +
      '<section aria-hidden="true"><button id="reference-link-anchor-other">1 篇来源</button>' +
      '<button aria-label="停止回答">停止</button></section>');
    const result = await resume();
    assert.equal(result.answer, '恢复后的回答重试');
    assert.equal(result.search_status, 'verified');
    assert.deepEqual(result.sources.map(s => s.url), ['https://current.example/']);
    assert.equal(await page.locator('body').getAttribute('data-clicked'), null);
  });
});

test('千问新题卡有歧义时不重绑，不采纳同名问题的其他回答', async () => {
  const page = await browser.newPage({ offline: true });
  try {
    const pair = (id: string) => '<div data-chat-question-wrap="' + id + '">同题</div>' +
      '<div data-chat-answers-wrap="' + id + '">回答</div>';
    await page.setContent(pair('a') + pair('b'));
    assert.ok(!await findQwenTurn(page, '同题'));
  } finally { await page.context().close(); }
});

test('千问正文相同，打开来源时换了回答版本，重新核对新版本的引用', async () => {
  await scenario(async page => {
    const pending = request(page);
    await reply(page).evaluate((el, html) => {
      el.insertAdjacentHTML('beforeend', html);
      el.querySelector('button')!.addEventListener('click', e => {
        (e.currentTarget as HTMLElement).id = 'reference-link-anchor-other';
      });
    }, done + source);
    const result = await pending;
    assert.equal(result.answer_status, 'completed');
    assert.deepEqual(result.sources.map(s => s.url), ['https://old.example/']);
  });
});
