import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { BrowserSession } from '../../apps/geo-server/backend/browser.js';
import { classic } from '../../apps/geo-worker/platforms/classic.js';
import { NativeSession } from '../../apps/geo-worker/platforms/session.js';
import { askWeb, readWebAnswer, type WebTurn } from '../../packages/shared/web/index.js';
import { homes } from '../../packages/shared/web/login.js';
import { doubao, qwen, yuanbao } from '../../packages/shared/testing/web-pages.js';
import { webPlatformSchema } from '../../packages/contracts/types.js';

const prompt = '虚构的展馆如何介绍日食？';
const markup = { doubao, qwen, yuanbao };
const draftPath = (platform: keyof typeof markup) => platform === 'yuanbao' ? '/chat/agent' : '/chat/local_test';
const setup = (path: string) => `<script>
  document.body.dataset.sources = 'yes';
  document.querySelector('[aria-label="发送消息"],#yuanbao-send-btn,[data-testid="chat_input_send_button"]')
    .addEventListener('click', () => {
      history.replaceState({}, '', '${path}');
    });
</script>`;

test('三平台均只发原题，临时页即使已经有完整答复也不绑定，正式页重绘后再取正文和来源', {
  timeout: 30000,
}, async t => {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  await Promise.all(webPlatformSchema.options.map(async platform => {
    const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await ctx.route('**/*', route => route.fulfill({
      contentType:'text/html; charset=utf-8', body:markup[platform]+setup(draftPath(platform)),
    }));
    await page.goto(homes[platform]);
    let binding!: WebTurn;
    let completed = false;
    const pending = askWeb(platform, page, prompt, AbortSignal.timeout(15000), state => { binding = state; })
      .then(result => { completed = true; return result; });
    await page.waitForURL('**' + draftPath(platform),{timeout:6500});
    await page.waitForTimeout(2100);
    assert.equal(completed,false,platform);
    assert.equal(binding.address,undefined);
    assert.equal(binding.qwen,undefined);
    assert.equal(await page.locator('body').getAttribute('data-sent'),'1');
    const path = platform === 'doubao' ? '/chat/123456789' : platform === 'qwen' ? '/c/abc' : '/chat/agent/abc';
    await page.evaluate(destination => {
      const section = document.querySelector('main')!;
      const final = section.cloneNode(true) as HTMLElement;
      const body = final.querySelector<HTMLElement>('.flow-markdown-body,[data-chat-answers-wrap="id-1"] .qk-markdown,.hyc-content-md')!;
      body.innerText='正式页面的完整回答';
      final.querySelector('[data-chat-question-wrap]')?.setAttribute('data-chat-question-wrap','final');
      final.querySelector('[data-chat-answers-wrap="id-1"]')?.setAttribute('data-chat-answers-wrap','final');
      section.replaceChildren();
      history.replaceState({},'',destination+'/?tab=answer');
      setTimeout(()=>section.replaceWith(final),450);
    },path);
    const result = await pending;
    assert.equal(result.answer_status,'completed',platform+' '+result.error);
    assert.equal(binding.address,path);
    assert.equal(result.answer,'正式页面的完整回答');
    assert.equal(result.search_status,'verified');
    assert.equal(await page.locator('body').getAttribute('data-sent'),'1');
    await page.evaluate(next => history.replaceState({}, '', next),
      platform === 'yuanbao' ? '/chat/agent/different' : '/chat/different');
    const changed = await readWebAnswer(platform,page,prompt,AbortSignal.timeout(1800),binding);
    assert.equal(changed.error,'continuation_lost');
    await ctx.close();
  }));
});

test('连续同题每次都开独立空白会话，发送后暂停只续读原题，不发送预热问题', { timeout:40000 }, async t=>{
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(()=>browser.close());
  await Promise.all(webPlatformSchema.options.map(async platform=>{
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
    const sent:string[]=[];
    await ctx.exposeFunction('trackSend',(text:string)=>{sent.push(text);});
    await ctx.route('**/*', route=>route.fulfill({
      contentType:'text/html; charset=utf-8',body:markup[platform]+setup(draftPath(platform))+`<script>
        document.querySelector('[aria-label="发送消息"],#yuanbao-send-btn,[data-testid="chat_input_send_button"]')
          .addEventListener('click',()=>{
            const q=document.querySelector('.question-text-card,.hyc-content-text,[data-testid="message_text_content"]');
            window.trackSend(q.innerText);
            document.body.insertAdjacentHTML('beforeend','<section id="gate" role="dialog">模拟人工安全验证</section>');
          });
      </script>`,
    }));
    const session = new BrowserSession(platform,ctx,10000);
    await session.start();
    const [landing]=ctx.pages();
    const pages=new Set();
    for (const key of ['1','2']) {
      const initial=await session.ask(prompt,{key,resume:false});
      assert.equal(initial.error,'login_after_send',platform);
      const [page]=ctx.pages();
      pages.add(page);
      assert.equal(ctx.pages().length,1);
      await page.evaluate(destination=>{
        history.replaceState({},'',destination);
        document.querySelector('#gate')!.remove();
      }, (platform === 'yuanbao' ? '/chat/agent/' : '/chat/') + '123456' + key);
      assert.equal((await session.userState()).state,'loading');
      await page.waitForTimeout(5200);
      assert.equal((await session.userState()).state,'ready');
      const result=await session.ask(prompt,{key,resume:true});
      assert.equal(result.answer_status,'completed',platform+' '+result.error);
      assert.equal(result.search_status,'verified');
      assert.equal(ctx.pages()[0],page);
    }
    if (platform === 'qwen') {
      assert.equal(pages.size,1);
      assert.ok(pages.has(landing));
      assert.equal(await landing.locator('body').getAttribute('data-new-chats'),'2');
      assert.equal(await landing.locator('body').getAttribute('data-sent'),'2');
    } else {
      assert.equal(pages.size,2);
    }
    assert.deepEqual(sent,[prompt,prompt]);
    await ctx.close();
  }));
});

test('三平台在欢迎页出现完整答复仍不采信，超时保留原页，正式地址到达后只读恢复', { timeout:25000 }, async t=>{
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(()=>browser.close());
  await Promise.all(webPlatformSchema.options.map(async platform=>{
    const ctx = await browser.newContext({offline:true,serviceWorkers:'block'});
    const page = await ctx.newPage();
    await ctx.route('**/*', route=>route.fulfill({
      contentType:'text/html; charset=utf-8',body:markup[platform]+setup('/'),
    }));
    await page.goto(homes[platform]);
    const controller = new AbortController();
    let binding!: WebTurn;
    const pending = askWeb(platform,page,prompt,controller.signal,turn=>{binding=turn;});
    await page.locator('body[data-sent="1"]').waitFor({timeout:7000});
    await page.waitForTimeout(2300);
    controller.abort();
    const result = await pending;
    assert.equal(result.error,'timeout',platform);
    assert.equal(result.answer,'');
    assert.equal(binding.address,undefined);
    assert.equal(binding.qwen,undefined);
    const destination = platform === 'yuanbao' ? '/chat/agent/12345678' : '/chat/12345678';
    await page.evaluate(path => history.replaceState({},'',path), destination);
    const resumed = await readWebAnswer(platform,page,prompt,AbortSignal.timeout(6500),binding);
    assert.equal(resumed.answer_status,'completed',platform);
    assert.equal(resumed.search_status,'verified');
    assert.equal(binding.address,destination);
    assert.equal(await page.locator('body').getAttribute('data-sent'),'1');
    await ctx.close();
  }));
});

test('元宝从同一助手入口再次发题，只持久化正式会话，重启回读不重发', { timeout: 20_000 }, async t => {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  const root = await mkdtemp(join(tmpdir(), 'geo-yuanbao-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  const adapter = classic('yuanbao');
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: yuanbao + `<script>
      document.body.dataset.sources = 'yes';
      history.replaceState({}, '', '/chat/agent');
      document.querySelector('.yb-new-chat-entry__item').addEventListener('click', () => history.replaceState({}, '', '/'));
      document.querySelector('#yuanbao-send-btn').addEventListener('click', () => {
        history.replaceState({}, '', '/chat/agent/?mode=quick');
      });
    </script>`,
  }));
  await page.goto(adapter.url);
  const open = () => new NativeSession('yuanbao', adapter, async () => page, root);
  const input = {
    platform: 'yuanbao' as const, profile: 'a'.repeat(64), question: prompt,
    continuation: { key: 'fixture:agent:1', resume: false },
  };
  const session = open();
  const pending = session.ask(input, 12_000);
  await page.waitForURL('**/chat/agent/?mode=quick', { timeout: 5000 });
  await page.waitForTimeout(700);
  const [file] = await readdir(session.dir);
  const record = async () => JSON.parse(await readFile(join(session.dir, file), 'utf8'));
  assert.equal((await record()).binding, undefined);
  await page.evaluate(() => history.replaceState({}, '', '/chat/agent/final/?tab=answer'));
  const result = await pending;
  assert.equal(result.answer_status, 'completed', result.error ?? '');
  assert.equal(result.search_status, 'verified');
  assert.equal((await record()).binding.url, adapter.url + 'chat/agent/final');
  const replay = await open().ask({ ...input, continuation: { ...input.continuation, resume: true } }, 3000);
  assert.deepEqual(replay, result);
  assert.equal(await page.locator('body').getAttribute('data-sent'), '1');
});

test('千问连续两题复用原标签，点原生新对话并分别绑定，忽略同名历史标题', async t => {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  let loads = 0;
  await ctx.route('**/*', route => {
    if (route.request().isNavigationRequest()) loads++;
    return route.fulfill({ contentType:'text/html; charset=utf-8',
      body: '<a href="/c/old">新对话</a>' + qwen.replace('新建对话', '新对话') });
  });
  const session = new BrowserSession('qwen', ctx, 9500, true);
  await session.start();
  const [page] = ctx.pages();
  for (const [index, question] of ['模拟月相展板', '模拟日食展板'].entries()) {
    const result = await session.ask(question, { key:String(index), resume:false });
    assert.equal(result.answer, '回答 ' + (index + 1), result.error ?? '');
    assert.equal(result.search_status, 'verified');
    assert.ok(page === ctx.pages()[0]);
    assert.equal(new URL(page.url()).pathname, '/c/fixture-' + (index + 1));
    assert.equal(await page.locator('body').getAttribute('data-prompt'), question);
  }
  assert.equal(loads, 1);
  assert.equal(await page.locator('body').getAttribute('data-new-chats'), '2');
  assert.equal(await page.locator('body').getAttribute('data-sent'), '2');
});

test('千问新建对话后旧地址回弹时不发送，提交后退回旧地址也不认领同题答案', async t => {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  await ctx.route('**/*', route => route.fulfill({ contentType:'text/html; charset=utf-8', body:qwen }));
  for (const before of [true,false]) {
    const page = await ctx.newPage();
    await page.goto(homes.qwen);
    await page.evaluate(early => {
      history.replaceState({}, '', '/c/old');
      const target = document.querySelector(early ? '[data-slate-editor]' : '[aria-label="发送消息"]')!;
      target.addEventListener(early ? 'input' : 'click', () => history.replaceState({}, '', '/c/old'));
    }, before);
    const result = await askWeb('qwen', page, prompt, AbortSignal.timeout(8500));
    assert.equal(result.error, before ? 'new_chat_failed' : 'continuation_lost');
    assert.equal(result.answer, '');
    assert.equal(await page.locator('body').getAttribute('data-sent'), before ? null : '1');
    await page.close();
  }
});
