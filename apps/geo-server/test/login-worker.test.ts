import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { BrowserSession, ProfileSessions, type Session } from '../backend/browser.js';
import { createWorker } from '../backend/worker-http.js';
import { homes, loginFrame, loginState, restrictNavigation } from '../../../packages/shared/web/login.js';
import { qwen } from '../../../packages/shared/testing/web-pages.js';

const guest = `<button hidden id="guest" onclick="document.querySelector('iframe').hidden=false">登录</button>
  <iframe hidden style="position:fixed;left:100px;top:100px;width:500px;height:300px;border:0"
    src="https://passport.qianwen.com/login"></iframe>
  <script>
    if (localStorage.mock === 'ok') {
      document.querySelector('button').remove();
      document.querySelector('iframe').remove();
    } else {
      // A guest editor renders before the login trigger on the real site.
      setTimeout(() => document.querySelector('#guest').hidden = false, 900);
      addEventListener('message', event => {
        if (event.origin !== 'https://passport.qianwen.com' || event.data !== 'ok') return;
        localStorage.mock = 'ok';
        document.querySelector('button').remove();
        document.querySelector('iframe').remove();
      });
    }
  </script>`;
const portal = `<input style="position:fixed;left:0;top:0;height:50px;width:240px"
  onkeydown="if(event.key==='Enter' && this.value==='123') parent.postMessage('ok','https://www.qianwen.com')">`;

test('延迟出现登录按钮也不会误判为已登录，个人账号重启、解绑与默认账号隔离', { timeout: 45_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'geo-login-'));
  let launches = 0;
  const profiles = new ProfileSessions('qwen', root, async path => {
    launches++;
    assert.notEqual(path, root);
    const context = await chromium.launchPersistentContext(path, {
      headless: process.env.TEST_HEADED !== '1', offline: true, serviceWorkers: 'block',
    });
    await context.route('**/*', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: route.request().url().startsWith('https://passport.') ? portal : guest + qwen,
    }));
    return context;
  }, 8000, 2500);
  const admin: Session = {
    platform: 'qwen', ready: async () => true,
    ask: async () => { throw new Error('never access the default account'); },
  };
  const app = await createWorker('test', admin, profiles);
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  await app.listen(0, '127.0.0.1');
  const endpoint = await app.getUrl();
  const first = 'a'.repeat(64), second = 'b'.repeat(64);
  const request = (url: string, body?: object) => fetch(endpoint + url, {
    headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
  });
  const login = async (action: string, args = {}) =>
    (await request('/login', { profile: first, action, ...args })).json();
  const status = async (profile: string) => (await request('/ready?profile=' + profile)).json();
  const ask = async (profile: string) => (await request('/ask', { platform: 'qwen', profile, question: '问题' })).json();
  assert.equal((await request('/login', { action: 'start' })).status, 400);
  assert.equal((await request('/login', { action: 'start', profile: '../unsafe' })).status, 400);
  assert.equal((await request('/login', { profile: first, action: 'key', key: 'Control+L' })).status, 400);
  assert.equal((await request('/login', { profile: first, action: 'start', url: 'https://example.com' })).status, 400);
  assert.equal((await request('/ready?profile=')).status, 400);
  assert.equal((await request('/ready').then(r => r.json())).ready, true);
  assert.equal((await status(first)).state, 'idle');
  assert.equal((await ask(first)).answer_status, 'needs_login');
  assert.equal(launches, 0);
  const start = await login('start');
  assert.equal(start.state, 'login');
  assert.match(start.image, /^data:image\/jpeg;base64,/);
  assert.ok(start.width && start.height);
  assert.equal((await ask(first)).answer_status, 'needs_login');
  assert.equal((await status(second)).state, 'idle');
  assert.equal((await login('click', { x: 4000, y: 0 })).error, 'input_blocked');
  assert.equal((await login('click', { x: 120, y: 120 })).state, 'login');
  await login('text', { text: '123' });
  assert.deepEqual(await login('key', { key: 'Enter' }), { state: 'loading' });
  assert.equal((await status(first)).ready, false);
  for (let i = 0; i < 12; i++) {
    await sleep(500);
    const frame = await login('frame');
    assert.equal(frame.image, undefined);
    if (frame.state === 'ready') break;
    assert.equal(frame.state, 'loading');
  }
  assert.equal((await login('frame')).image, undefined);
  assert.equal((await status(first)).ready, true);
  const asking = ask(first);
  await sleep(100);
  assert.equal((await login('start')).state, 'busy');
  assert.equal((await asking).answer_status, 'completed');
  await sleep(3000);
  assert.equal((await status(first)).state, 'ready');
  assert.equal(launches, 2);
  assert.equal((await login('start', { profile: second })).state, 'login');
  assert.equal((await login('disconnect')).state, 'idle');
  assert.equal((await status(first)).state, 'idle');
  assert.equal((await status(second)).state, 'login');
  assert.equal((await login('start')).state, 'login');
});

test('轮询时只关闭延迟显示的千问推广弹窗，保留验证弹窗', async () => {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  try {
    const page = await browser.newPage({ offline: true });
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: '<button>登录</button><div role="dialog" id="verify"><button onclick="this.parentElement.remove()">关闭</button></div>',
    }));
    await page.goto('https://www.qianwen.com/');
    const frame = () => loginFrame('qwen', page, { profile: 'a'.repeat(64), action: 'frame' });
    await frame();
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
      '<div role="dialog" data-promotion-popup-id="go"><button onclick="this.parentElement.remove()">关闭</button></div>'));
    assert.equal((await frame()).state, 'login');
    assert.equal(await page.locator('#verify').isVisible(), true);
    assert.equal(await page.locator('[data-promotion-popup-id]').count(), 0);
  } finally {
    await browser.close();
  }
});

test('短信提交后延迟出现图形验证，轮询和任务探测等待管理员操作，验证消失后再次确认', { timeout: 20_000 }, async t => {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const sms = `<section role="dialog" id="sms">
    <button style="position:fixed;left:10px;top:160px;width:160px;height:40px"
      onclick="submitCode()">登录</button></section>
    <script>
      function submitCode() {
        document.querySelector('#sms').remove();
        setTimeout(() => {
          const extra = document.createElement('iframe');
          extra.style = 'position:fixed;left:50px;top:100px;width:400px;height:260px;border:0';
          extra.src = 'https://captcha.aliyun.com/challenge';
          document.body.append(extra);
        }, 1400);
      }
      addEventListener('message', event => {
        if (event.origin === 'https://captcha.aliyun.com' && event.data === 'fixture-done')
          document.querySelector('iframe').remove();
      });
    </script>`;
  const manual = `<button style="position:fixed;top:0;left:0;width:160px;height:60px"
    onclick="parent.postMessage('fixture-done','https://www.qianwen.com')">模拟人工确认</button>`;
  await context.route('**/*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: route.request().url() === homes.qwen ? sms + qwen : manual,
  }));
  await restrictNavigation('qwen', context);
  const session = new BrowserSession('qwen', context, 8000, true, false);
  await session.start();
  const profile = 'a'.repeat(64);
  const frame = () => session.login({ action: 'frame', profile });
  // The guest editor becomes visible before a separate challenge iframe loads.
  assert.equal((await frame()).state, 'login');
  assert.deepEqual(await session.login({ action: 'click', x: 60, y: 175, profile }), { state: 'loading' });
  await sleep(850);
  assert.equal(await session.ready(), false);
  const page = context.pages().at(-1)!;
  await page.frameLocator('iframe').getByRole('button').waitFor({ timeout: 4000 });
  assert.equal((await session.userState()).state, 'login');
  const gate = await frame();
  assert.equal(gate.state, 'login');
  assert.match(gate.image!, /^data:image\/jpeg;base64,/);
  assert.equal(await session.ready(), false);
  // The manual challenge stays interactive, while controls behind it stay blocked.
  const send = (await page.locator('[aria-label="发送消息"]').boundingBox())!;
  assert.equal((await session.login({ action: 'click', x: send.x + 2, y: send.y + 2, profile })).error, 'input_blocked');
  assert.deepEqual(await session.login({ action: 'click', x: 100, y: 125, profile }), { state: 'loading' });
  await sleep(3900);
  assert.deepEqual(await frame(), { state: 'loading' });
  await sleep(1200);
  assert.deepEqual(await frame(), { state: 'ready' });
  assert.equal(await page.locator('body').getAttribute('data-sent'), null);
  assert.equal(await session.ready(), true);
  // A challenge origin must never become the top-level browser page.
  await assert.rejects(page.goto('https://captcha.aliyun.com/challenge', { timeout: 2500 }));
});

test('忽略聊天中的验证措辞和隐藏控件，识别可见的图形验证弹窗及元宝验证框', async t => {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8',
    body: '<div class="ql-editor" contenteditable="true"></div>' +
      '<div class="agent-chat__list__item--ai"><div class="captcha" role="dialog">请完成安全验证</div></div>' +
      '<div id="captcha-box" hidden>图形验证</div><dialog hidden>拖动滑块</dialog>',
  }));
  await page.goto(homes.yuanbao);
  assert.equal(await loginState('yuanbao', page), 'ready');
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<section role="dialog">请先完成图形验证</section>'));
  assert.equal(await loginState('yuanbao', page), 'login');
  await page.evaluate(() => {
    document.querySelector('section')!.remove();
    document.body.insertAdjacentHTML('beforeend', '<iframe src="https://t.captcha.qq.com/show"></iframe>');
  });
  assert.equal(await loginState('yuanbao', page), 'login');
  await page.locator('iframe').evaluate(el => el.remove());
  assert.equal(await loginState('yuanbao', page), 'ready');
});
