import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { ProfileSessions, type Session } from '../src/browser.js';
import { createWorker } from '../src/worker-http.js';
import { loginFrame } from '../src/web/login.js';
import { qwen } from './web-pages.js';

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
  assert.deepEqual(await login('key', { key: 'Enter' }), { state: 'ready' });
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
