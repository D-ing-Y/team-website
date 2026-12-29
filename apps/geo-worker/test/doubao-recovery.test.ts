import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { doubao } from '../../../packages/shared/testing/web-pages.js';
import { classic } from '../platforms/classic.js';
import { NativeSession } from '../platforms/session.js';

let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' }); });
after(async () => { await browser?.close(); });

const question = '虚构的云帆科技馆几点开放？';
const oldPath = '/chat/777';
const formal = '/chat/101';
const draft = '/chat/local-1';

async function paused(t: TestContext, path: string, hidePrompt = false) {
  const root = await mkdtemp(join(tmpdir(), 'doubao-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  t.after(() => ctx.close());
  const sends: string[] = [];
  await ctx.exposeFunction('trackSend', (text: string) => sends.push(text));
  const body = doubao.replace("'/chat/' + state.sent", JSON.stringify(path))
    .replace('data-testid="login_content"', 'id="captcha_container"') + `
    <a href="/chat/555" onclick="event.preventDefault();history.pushState({}, '', this.href)">昨日记录</a>
    <aside><button onclick="history.pushState({}, '', '/chat/45678')">更早记录</button></aside>
    <script>
      document.body.dataset.login = 'yes';
      document.querySelector('[data-testid=chat_input_send_button]').addEventListener('click', () => {
        window.trackSend(document.body.dataset.prompt);
        resetEditor();
        thread.hidden = ${hidePrompt};
      });
    </script>`;
  await ctx.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body }));
  const page = await ctx.newPage();
  await page.goto('https://www.doubao.com' + oldPath);
  let connected = page;
  const worker = new NativeSession('doubao', classic('doubao'), async () => connected, root);
  const input = { platform: 'doubao' as const, profile: 'a'.repeat(64), question };
  const ask = (resume: boolean, session = worker) => session.ask({ ...input, continuation: { key: 'test:doubao:0', resume } }, 12_000);
  assert.equal((await ask(false)).error, 'login_after_send');
  assert.equal((await worker.status()).held, true);
  assert.equal(new URL(page.url()).pathname, path);
  assert.deepEqual(sends, [question]);

  async function finish(destination: string, delay = 0) {
    await page.evaluate(({ destination, delay }) => {
      document.getElementById('captcha_container')!.remove();
      const thread = document.getElementById('thread')!;
      setTimeout(() => {
        history.replaceState({}, '', destination);
        thread.hidden = false;
        document.getElementById('stop')!.hidden = true;
        thread.querySelector('.flow-markdown-body')!.textContent = '本轮新回答';
        thread.lastElementChild!.insertAdjacentHTML('beforeend', '<button data-testid="copy_message">复制</button>');
      }, delay);
    }, { destination, delay });
    if (!delay) await page.locator('#thread [data-testid=copy_message]').waitFor();
  }
  async function replaceTab() {
    const html = await page.content();
    connected = await ctx.newPage();
    await connected.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
    await connected.goto(page.url());
  }
  const restart = () => new NativeSession('doubao', classic('doubao'), async () => connected, root);
  return { page, finish, replaceTab, worker, sends, ask, restart };
}

for (const [name, path, hidden] of [
  ['临时地址转正式地址', draft, false],
  ['验证结束后才显示原题', formal, true],
  ['已绑定且地址不变', formal, false],
] as const) {
  test('豆包原生交还后只读本轮，' + name, { timeout: 25_000 }, async t => {
    const { finish, worker, sends, ask } = await paused(t, path, hidden);
    await finish(formal, 450);
    assert.equal((await worker.status('close')).ready, true);
    const result = await ask(true);
    assert.equal(result.answer_status, 'completed', result.error ?? '');
    assert.equal(result.answer, '本轮新回答');
    assert.deepEqual(await ask(true), result);
    assert.deepEqual(sends, [question]);
  });
}

for (const [scenario, path, destination] of [
  ['错题', draft, formal],
  ['多题', draft, formal],
  ['退回发送前同题对话', draft, oldPath],
  ['点击同题历史', draft, '/chat/555'],
  ['页面自行恢复已有同题历史', draft, '/chat/555'],
  ['点击无链接同题历史', draft, '/chat/45678'],
  ['替换标签页', draft, formal],
  ['已绑定后地址改变', formal, '/chat/202'],
] as const) {
  test('豆包原生交还遇到' + scenario + '时拒绝读取且不重发', { timeout: 20_000 }, async t => {
    const { page, finish, replaceTab, worker, sends, ask } = await paused(t, path, scenario === '点击无链接同题历史');
    if (scenario === '点击同题历史') await page.getByRole('link', { name: '昨日记录' }).click();
    if (scenario === '点击无链接同题历史') await page.getByRole('button', { name: '更早记录' }).click();
    await finish(destination);
    await page.locator('#thread').evaluate((thread, action) => {
      if (action === '错题') thread.querySelector('[data-testid=message_text_content]')!.textContent = '其他问题';
      if (action === '多题') thread.append(thread.firstElementChild!.cloneNode(true));
      thread.querySelector('.flow-markdown-body')!.textContent = '不应采集的历史回答';
    }, scenario);
    if (scenario === '替换标签页') await replaceTab();
    assert.equal((await worker.status('close')).ready, true);
    const result = await ask(true);
    assert.notEqual(result.answer_status, 'completed');
    assert.equal(result.answer, '');
    assert.deepEqual(sends, [question]);
  });
}

test('豆包未绑定时重启或重新加载页面不猜测最近一条回答，也不重新提问', async t => {
  const { page, worker, restart, finish, sends, ask } = await paused(t, draft);
  await finish(formal);
  for (const resume of [true, false]) assert.equal((await ask(resume, restart())).error, 'native_unbound');
  await page.reload();
  await worker.status('close');
  assert.equal((await ask(true)).error, 'native_mismatch');
  assert.deepEqual(sends, [question]);
});

test('交还后等待原题时切换到同题历史，未绑定也不得认领', async t => {
  const { page, worker, finish, sends, ask } = await paused(t, draft, true);
  await finish('/chat/45678', 750);
  await worker.status('close');
  const result = ask(true);
  await page.waitForTimeout(350);
  await page.getByRole('button', { name: '更早记录' }).click();
  const output = await result;
  assert.equal(output.error, 'native_mismatch');
  assert.equal(output.answer, '');
  assert.deepEqual(sends, [question]);
});

async function composition(t: TestContext, legacy = false) {
  const root = await mkdtemp(join(tmpdir(), 'doubao-input-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  const page = await browser.newPage({ offline:true, serviceWorkers:'block' });
  t.after(() => page.context().close());
  const body = legacy ? doubao.replace('<div class="tiptap ProseMirror" contenteditable="true"></div>',
    '<textarea data-testid="chat_input_input"></textarea>') : doubao;
  await page.route('**/*', route => route.fulfill({contentType:'text/html; charset=utf-8', body}));
  await page.goto('https://www.doubao.com/chat/');
  const adapter = classic('doubao');
  const make = () => new NativeSession('doubao', adapter, async () => page, root);
  const worker = make();
  const ask = (session = worker, resume = false, index = 1) => session.ask({
    platform:'doubao', profile:'a'.repeat(64), question, continuation:{key:'compose:doubao:' + index, resume},
  }, 10_000);
  const field = page.locator('[contenteditable],textarea');
  const draft = () => field.evaluate(el => el instanceof HTMLTextAreaElement ? el.value : (el as HTMLElement).innerText.trim());
  const sends = () => page.locator('body').getAttribute('data-sent');
  const button = page.getByTestId('chat_input_send_button');
  return { page, ask, worker, make, field, draft, sends, button };
}

test('本轮回答可打开资料，失败后下一题只清理原编辑器中未改动的程序输入', {timeout:20_000}, async t => {
  const { page, ask, worker, draft, sends } = await composition(t);
  await page.evaluate(() => { document.body.dataset.mismatch = 'yes'; });
  const first = await ask();
  assert.equal(first.error, 'native_mismatch');
  assert.equal(first.answer, '');
  assert.equal(await sends(), '1');
  await page.evaluate(() => {
    delete document.body.dataset.mismatch;
    document.body.dataset.sources = 'yes';
  });
  const second = await ask(worker, false, 2);
  assert.equal(second.answer, '测试回答 2');
  assert.equal(second.search_status, 'verified');
  assert.equal(await draft(), '');
  assert.equal(await sends(), '2');
});

for (const legacy of [false, true]) {
  test('豆包发送按钮未就绪只清除本次程序残留，重试成功后不留草稿 ' + (legacy ? 'textarea' : 'ProseMirror'),
    {timeout:25_000}, async t => {
      const { button, ask, draft, sends, make } = await composition(t, legacy);
      await button.evaluate(el => el.setAttribute('disabled',''));
      assert.equal((await ask()).error,'input_failed');
      assert.equal(await draft(),'');
      assert.equal(await sends(),null);
      await button.evaluate(el => el.removeAttribute('disabled'));
      const result = await ask();
      assert.equal(result.answer_status,'completed',result.error ?? '');
      assert.equal(await draft(),'');
      assert.deepEqual(await ask(make(), true),result);
      assert.equal(await sends(),'1');
    });
}

test('用户已手动发送输入框内容时不补发，不把手动回答当采集结果', {timeout:18_000}, async t => {
  const { page, ask, make, sends } = await composition(t);
  await page.evaluate(() => {
    document.querySelector('[contenteditable]')!.addEventListener('input', () => {
      document.querySelector<HTMLButtonElement>('[data-testid=chat_input_send_button]')!.click();
    }, {once:true});
  });
  const out = await ask();
  assert.equal(out.error,'native_conflict');
  assert.equal(out.answer,'');
  for (const resume of [false,true]) assert.equal((await ask(make(),resume)).error,'native_unbound');
  assert.equal(await sends(),'1');
});

test('已有完全相同的草稿不清除，用户手动发出后任务重试不补发', async t => {
  const { field, draft, ask, make, button, sends } = await composition(t);
  await field.fill(question);
  assert.equal((await ask()).error, 'native_conflict');
  assert.equal(await draft(), question);
  await button.click();
  await field.fill('');
  assert.equal((await ask(make())).error, 'native_unbound');
  assert.equal(await sends(), '1');
});

test('用户在最终发送检查后抢先点击，采集端不再提交也不认领', async t => {
  const { button, ask, make, sends } = await composition(t);
  const click = button.click;
  t.mock.method(Object.getPrototypeOf(button), 'click', async function(this: typeof button, opts: Parameters<typeof click>[0]) {
    if (!opts?.trial && await this.getAttribute('data-testid') === 'chat_input_send_button')
      await this.evaluate(el => (el as HTMLButtonElement).click());
    await click.call(this, opts);
  });
  const out = await ask();
  assert.equal(out.error, 'native_mismatch');
  assert.equal(out.answer, '');
  assert.equal((await ask(make(), true)).error, 'native_unbound');
  assert.equal(await sends(), '1');
});

test('程序输入曾被人工改动，即使改回同样文字也不清除', async t => {
  const { field, draft, ask, button, sends } = await composition(t);
  await button.evaluate(el => el.setAttribute('disabled',''));
  const pending = ask();
  await field.page().waitForFunction(q => (document.querySelector('[contenteditable]') as HTMLElement).innerText === q,question);
  await field.fill('人工草稿');
  await field.fill(question);
  assert.equal((await pending).error, 'native_conflict');
  assert.equal(await draft(), question);
  assert.equal(await sends(), null);
});

test('既有草稿及输入失败期间用户的修改都保留', {timeout:16_000}, async t => {
  const { field, button, ask, draft, sends } = await composition(t);
  await field.fill('用户自己写的草稿');
  assert.equal((await ask()).error,'native_draft');
  assert.equal(await draft(),'用户自己写的草稿');
  await field.fill('');
  await button.evaluate(el => el.setAttribute('disabled',''));
  const pending = ask();
  await field.page().waitForFunction(q => (document.querySelector('[contenteditable]') as HTMLElement).innerText === q,question);
  await field.fill('修改后的手写草稿');
  assert.equal((await pending).error,'native_conflict');
  assert.equal(await draft(),'修改后的手写草稿');
  assert.equal(await sends(),null);
});

test('豆包验证期间即使同题，稳定的回答编号被替换也不续读', async t => {
  const {page, finish, worker, ask, sends} = await paused(t, draft);
  await finish(formal);
  await page.locator('#thread [data-message-id]').evaluate(el => el.setAttribute('data-message-id','another-response'));
  await worker.status('close');
  const out = await ask(true);
  assert.equal(out.error,'native_mismatch');
  assert.equal(out.answer,'');
  assert.deepEqual(sends,[question]);
});
