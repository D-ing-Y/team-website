import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { chromium } from 'playwright';
import type { NativeContext } from '../src/native/adapter.js';
import { currentProfile, kimi } from '../src/native/kimi.js';

const html = `<meta charset="utf-8"><img class="user-avatar">
<div class="chat-input-editor" contenteditable="true" role="textbox"></div>
<button class="current-model" aria-expanded="false">
  <span class="model-name"><span class="name">快速</span></span><span class="current-effort">进阶</span>
</button><div id="menu" hidden>
  <button class="model-item" role="menuitemradio"><div class="model-name"><span class="name">K3</span></div></button>
  <button class="effort-item">思考强度</button>
  <button class="effort-option" role="menuitemradio" hidden><span class="effort-name">进阶</span></button>
</div>
<button class="send-button-container">发送</button>
<main></main><aside class="side-console-container"></aside>
<script>
const node = s => document.querySelector(s);
function toggle() {
  node('#menu').hidden = !node('#menu').hidden;
  node('.current-model').setAttribute('aria-expanded', String(!node('#menu').hidden));
}
node('.current-model').onclick = toggle;
node('.model-item').onclick = () => {
  node('.current-model .name').innerText = 'K3';
  node('.current-effort').innerText = '标准';
  toggle();
};
node('.effort-item').onclick = () => node('.effort-option').hidden = false;
node('.effort-option').onclick = () => { node('.current-effort').innerText = '进阶'; toggle(); };
node('.send-button-container').onclick = () => {
  sessionStorage.sent = Number(sessionStorage.sent || 0) + 1;
  const id = sessionStorage.sent;
  history.pushState(null, '', '/chat/fake-' + id);
  node('main').innerHTML = '<div class="chat-content-item-user"><div class="user-content__text"></div></div>' +
    '<div class="chat-content-item-assistant">' +
    '<div class="thinking-container"><div class="markdown-container"><div class="markdown">思考<a class="pua-ref-cite-tag" href="https://ignore.example/">旧</a></div></div></div>' +
    '<div class="markdown-container"><div class="markdown">本轮正文' + id +
    '<a class="pua-ref-cite-tag" href="https://info.example/a#:~:text=1">1</a>' +
    '<a class="pua-ref-cite-tag" href="https://info.example/b">2</a>' +
    '<a class="pua-ref-cite-tag" href="https://info.example/a">3</a>' +
    '<a class="pua-ref-cite-tag" href="https://info.example/c">4</a>' +
    '</div></div><div class="segment-assistant-actions"><button class="ref-action">3篇资料</button></div></div>';
  node('.user-content__text').innerText = node('.chat-input-editor').innerText;
  node('.chat-input-editor').innerText = '';
  node('.ref-action').onclick = () => {
    node('aside').innerHTML = '<div class="side-panel"><header class="top-bar"><button aria-label="关闭">×</button></header>' +
      '<div class="side-panel__content"><div class="sites">' +
      '<a class="site-item" href="https://info.example/b"><span class="site-title">乙</span></a>' +
      '<a class="site-item" href="https://info.example/a"><span class="site-title">甲</span></a>' +
      '<a class="site-item" href="https://info.example/c"><span class="site-name-text">乙网站</span></a></div></div></div>';
    node('.side-panel [aria-label=关闭]').onclick = () => node('aside').innerHTML = '';
  };
};
</script>`;

async function fixture(t: TestContext) {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(kimi.url);
  const sent: string[] = [];
  const ctx: NativeContext = {
    page, signal: AbortSignal.timeout(20000), question: '示范园假期如何安排？', resume: false,
    beforeSend: () => sent.push('send'), bind: (url, turn) => sent.push(url, turn), saveAnswer: text => sent.push(text),
  };
  return { page, ctx, sent };
}

test('Kimi changes model before effort, isolates repeat questions and joins titles by URL', async t => {
  const { page, ctx, sent } = await fixture(t);
  assert.deepEqual(await currentProfile(page), { model: '快速', mode: '进阶' });
  const first = await kimi.ask({ ...ctx, model: 'K3', mode: '进阶' });
  assert.deepEqual(await currentProfile(page), { model: 'K3', mode: '进阶' });
  assert.equal(first.answer, '本轮正文1');
  assert.equal(await page.locator('.side-panel').count(), 0);
  assert.equal(first.search_status, 'verified');
  assert.deepEqual(first.sources.map(s => [s.url, s.title]), [
    ['https://info.example/a#:~:text=1', '甲'], ['https://info.example/b', '乙'], ['https://info.example/c', ''],
  ]);
  await page.goto(kimi.url);
  await page.evaluate(() => document.querySelector('.send-button-container')!.addEventListener('click', () => {
    document.querySelector('.ref-action')?.remove();
  }));
  const second = await kimi.ask(ctx);
  assert.equal(second.answer, '本轮正文2');
  assert.equal(second.sources.length, 3);
  assert.equal(second.sources[0].title, '');
  assert.deepEqual(sent, ['send', kimi.url + 'chat/fake-1', '/chat/fake-1#1', first.answer,
    'send', kimi.url + 'chat/fake-2', '/chat/fake-2#1', second.answer]);
});

test('Kimi reads only the current drawer when the body has no citations', async t => {
  const { page, ctx } = await fixture(t);
  await page.evaluate(() => document.querySelector('.send-button-container')!.addEventListener('click', () => {
    document.querySelectorAll('.pua-ref-cite-tag').forEach(el => el.remove());
  }));
  const out = await kimi.ask(ctx);
  assert.equal(out.sources.length, 3);
  assert.equal(out.sources[0].title, '乙');
  assert.equal(out.sources[2].site, '乙网站');
  assert.equal(await page.locator('.side-panel').count(), 0);
  assert.equal(out.diagnostics?.inline, 0);
});

test('Kimi reports human intervention, unknown profiles and drafts before sending', async t => {
  const { page, ctx, sent } = await fixture(t);
  for (const [msg, state] of [['高峰期算力不足', 'capacity'], ['请完成安全验证', 'verification'], ['请先登录', 'login']]) {
    await page.locator('main').evaluate((el, message) => { el.innerHTML = '<div role="alert">' + message + '</div>'; }, msg);
    assert.equal(await kimi.state(page), state);
  }
  await page.goto(kimi.url);
  await page.locator('.chat-input-editor').fill('已有草稿');
  assert.equal((await kimi.ask(ctx)).error, 'new_chat_failed');
  await page.locator('.chat-input-editor').fill('');
  await page.locator('.current-effort').evaluate(el => el.remove());
  assert.equal((await kimi.ask(ctx)).error, 'native_mode_unavailable');
  await page.goto(kimi.url);
  await page.locator('main').evaluate(el => { el.innerHTML = '<div class="chat-content-item-assistant">旧回答</div>'; });
  assert.equal((await kimi.ask(ctx)).error, 'new_chat_failed');
  assert.deepEqual(sent, []);
});

test('Kimi binds across full-page navigation before a challenge and resumes read-only', async t => {
  const { ctx, page, sent } = await fixture(t);
  const url = kimi.url + 'chat/navigation';
  await page.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html +
    '<section class="chat-content-item-user"><div class="user-content__text">' + ctx.question + '</div></section>' +
    '<div id="challenge" role="dialog">请完成安全验证</div>' }));
  await page.locator('.send-button-container').evaluate((el, target) => {
    (el as HTMLButtonElement).onclick = () => { location.href = target; };
  }, url);
  const pending = await kimi.ask(ctx);
  assert.equal(pending.error, 'verification');
  const binding = { url, turn: '/chat/navigation#1' };
  assert.deepEqual(sent, ['send', url, binding.turn]);
  await page.locator('#challenge').evaluate(el => {
    el.outerHTML = '<section class="chat-content-item-assistant">' +
      '<div class="markdown-container"><div class="markdown">已恢复</div></div>' +
      '<div class="segment-assistant-actions">完成</div></section>';
  });
  const resumed = { ...ctx, binding, resume: true };
  assert.equal((await kimi.ask({ ...resumed, model: 'K3' })).error, 'continuation_lost');
  const out = await kimi.ask(resumed);
  assert.equal(out.answer, '已恢复');
  assert.equal(out.search_status, 'unverified');
  assert.deepEqual(sent, ['send', url, binding.turn, out.answer]);
});

test('Kimi waits for the server URL when Windows first renders a p-prefixed provisional turn', async t => {
  const { ctx, page, sent } = await fixture(t);
  const formal = '/chat/a0000000-0000-8000-9000-000000000001';
  await page.locator('.send-button-container').evaluate((button, path) => {
    button.addEventListener('click', () => {
      history.replaceState(null, '', '/chat/p0000000-0000-4000-b000-000000000000');
      setTimeout(() => history.replaceState(null,'',path), 950);
    });
  },formal);
  const result = await kimi.ask(ctx);
  assert.equal(result.answer_status,'completed');
  assert.deepEqual(sent.slice(0,3),['send',new URL(formal,kimi.url).href,formal+'#1']);
});

test('Kimi never uses or closes a pre-existing panel from another turn', async t => {
  const { page, ctx } = await fixture(t);
  await page.locator('aside').evaluate(el => {
    el.innerHTML = '<div class="side-panel"><header class="top-bar"><button aria-label="关闭">×</button></header>' +
      '<div class="side-panel__content"><div class="sites"><a class="site-item" href="https://old.example/">旧资料</a></div></div></div>';
    el.querySelector('button')!.onclick = () => { el.innerHTML = ''; };
    document.querySelector('.send-button-container')!.addEventListener('click', () => {
      document.querySelectorAll('.pua-ref-cite-tag').forEach(n => n.remove());
    });
  });
  const out = await kimi.ask(ctx);
  assert.deepEqual(out.sources, []);
  assert.equal(out.search_status, 'unverified');
  assert.equal(await page.locator('.site-item').innerText(), '旧资料');
});
