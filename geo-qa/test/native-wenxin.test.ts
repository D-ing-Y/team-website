import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { chromium } from 'playwright';
import type { NativeContext } from '../src/native/adapter.js';
import { wenxin } from '../src/native/wenxin.js';

const html = `<meta charset="utf-8"><img class="chat-aside-avatar-content">
<button data-testid="chat-mode-selector">对话</button><div id="menu" hidden>
<button role="menuitemradio" aria-checked="true" data-chat-mode="fast">对话</button>
<button role="menuitemradio" aria-checked="false" data-chat-mode="task">任务</button></div>
<textarea class="ci-textarea"></textarea><textarea></textarea>
<span class="ci-submit-button">发送</span><main id="conversation-flow-content"></main>
<a href="https://ignore.example/">其他链接</a>
<script>
const node = s => document.querySelector(s);
const menu = node('#menu');
node('[data-testid=chat-mode-selector]').onclick = () => menu.hidden = !menu.hidden;
node('.ci-submit-button').onclick = () => {
  history.pushState(null, '', '/search/12345');
  node('main').innerHTML = '<div class="cs-question-pure-text"></div>' +
    '<div class="cs-answer-container" data-status="GENERATING">' +
    '<div class="ai-entry-block ai-markdown"><div class="marklang">半截</div></div>' +
    '<ul class="reference-list"><li></li><li></li><li></li><li></li><li></li><li></li></ul></div>';
  node('.cs-question-pure-text').innerText = node('textarea').value;
  node('textarea').value = '';
  const cards = document.querySelectorAll('li');
  cards[0].setAttribute('data-long-press-ext-info', JSON.stringify({linkTitle: '乙', link: 'https://info.example/b'}));
  cards[0].innerHTML = '<span class="_tag_widget">公开资料</span>';
  cards[1].setAttribute('data-long-press-ext-info', 'broken');
  cards[2].setAttribute('data-long-press-ext-info', JSON.stringify({link: 'https://info.example/a'}));
  cards[3].setAttribute('data-long-press-ext-info', JSON.stringify({linkTitle: '无网址'}));
  cards[4].setAttribute('data-long-press-ext-info', JSON.stringify({linkTitle: '重复', link: 'https://info.example/b'}));
  setTimeout(() => {
    node('.marklang').innerHTML = '完整回答<span class="cosd-citation">1</span>';
    node('.cs-answer-container').setAttribute('data-status', 'COMPLETE');
  }, 200);
};
</script>`;

async function fixture(t: TestContext) {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(wenxin.url);
  const events: string[] = [];
  const ctx: NativeContext = {
    page, signal: AbortSignal.timeout(20000), question: '示范园附近可参观的公园？', resume: false,
    beforeSend: () => events.push('send'), bind: (url, turn) => events.push(url, turn), saveAnswer: text => events.push(text),
  };
  return { page, ctx, events };
}

test('Wenxin checks fast selection, waits for COMPLETE and accounts for imperfect cards', async t => {
  const { ctx, events } = await fixture(t);
  const out = await wenxin.ask(ctx);
  assert.equal(out.answer, '完整回答');
  assert.deepEqual(out.sources, [
    { url: 'https://info.example/b', title: '乙', site: 'info.example' },
    { url: 'https://info.example/a', title: '', site: 'info.example' },
  ]);
  assert.deepEqual(out.citations?.[0], { rank: 1, url: 'https://info.example/b', tags: ['公开资料'] });
  assert.deepEqual(out.diagnostics, { searched: true, declared: null, cards: 6, unique: 2,
    missingTitle: 1, missingUrl: 1, missingAttribute: 1, malformed: 1, readFailed: true });
  assert.deepEqual(events, ['send', wenxin.url + 'search/12345', '/search/12345#1', out.answer]);
});

test('Wenxin cannot infer fast from 对话, accept search pages or send on resume', async t => {
  const { ctx, page, events } = await fixture(t);
  assert.equal((await wenxin.ask({ ...ctx, mode: 'expert' })).error, 'quick_mode_unavailable');
  await page.locator('[data-chat-mode=fast]').evaluate(el => el.removeAttribute('aria-checked'));
  assert.equal((await wenxin.ask(ctx)).error, 'quick_mode_unavailable');
  assert.equal((await wenxin.ask({ ...ctx, resume: true })).error, 'continuation_lost');
  await page.goto('https://www.baidu.com/');
  assert.equal(await wenxin.state(page), 'loading');
  assert.deepEqual(events, []);
});

test('Wenxin read-only resume uses the bound turn, preserving a non-search answer', async t => {
  const { ctx, page, events } = await fixture(t);
  const binding = { url: wenxin.url + 'search/100', turn: '/search/100#2' };
  await page.goto(binding.url);
  await page.locator('main').evaluate((root, question) => {
    root.innerHTML = '<div class="cs-question-pure-text">旧问题</div><div class="cs-answer-container" data-status="COMPLETE">' +
      '<div class="ai-entry-block ai-markdown"><div class="marklang">旧回答</div></div>' +
      '<li data-long-press-ext-info></li></div><div class="cs-question-pure-text">' + question + '</div>' +
      '<div class="cs-answer-container" data-status="COMPLETE"><div class="ai-entry-block ai-markdown">' +
      '<div class="marklang">新回答 https://example.org/</div></div></div>';
  }, ctx.question);
  const out = await wenxin.ask({ ...ctx, binding, mode: 'fast', resume: true });
  assert.equal(out.answer, '新回答 https://example.org/');
  assert.equal(out.answer_status, 'completed');
  assert.equal(out.search_status, 'unverified');
  assert.equal(out.error, 'search_not_observed');
  assert.deepEqual(out.sources, []);
  await page.goto(wenxin.url + 'search/101');
  assert.equal((await wenxin.ask({ ...ctx, binding, mode: 'fast', resume: true })).error, 'continuation_lost');
  assert.deepEqual(events, [out.answer]);
});
