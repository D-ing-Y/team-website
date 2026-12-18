import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, type BrowserContext } from 'playwright';
import { BrowserSession, ProfileSessions } from '../backend/browser.js';
import { failure, retryBeforeSend, type WebPlatform } from '../../../packages/contracts/types.js';
import { workerClient } from '../backend/worker-client.js';
import { createWorker } from '../backend/worker-http.js';
import { doubao, qwen, yuanbao } from '../../../packages/shared/testing/web-pages.js';

const profile = 'b'.repeat(64);
const question = '模拟科技馆的展位';
const signal = () => AbortSignal.timeout(20_000);
const initial = { key: 'test-question-1', resume: false };
const resume = { ...initial, resume: true };

test('仅明确未发送的异常允许重试', () => {
  for (const reason of ['manual_control', 'needs_login', 'input_failed', 'timeout_before_send']) {
    assert.ok(retryBeforeSend(reason));
  }
  for (const reason of ['request_failed', 'timeout', 'send_uncertain', 'continuation_lost', 'login_after_send', 'unknown', null]) {
    assert.equal(retryBeforeSend(reason), false);
  }
});

test('网页平台人工接管保留同一页面并暂停所有提问，释放后只读原回答及来源', { timeout: 55_000 }, async t => {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  const html = { doubao, qwen, yuanbao };
  await Promise.all((Object.keys(html) as WebPlatform[]).map(async platform => {
    const chat = platform === 'yuanbao' ? '/chat/agent/' : '/chat/';
    const root = await mkdtemp(join(tmpdir(), 'geo-takeover-'));
    const dir = join(root, 'site-profiles', profile);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, '.site-linked'), '');
    let ctx!: BrowserContext;
    let opened = 0, sent = 0;
    const profiles = new ProfileSessions(platform, root, async () => {
      opened++;
      ctx = await browser.newContext({ offline: true, serviceWorkers: 'block', viewport: null });
      await ctx.exposeFunction('recordClick', () => { sent++; });
      await ctx.route('**/*', route => route.fulfill({ contentType:'text/html; charset=utf-8',
        body: html[platform] + `<script>
          document.body.dataset.sources='yes';
          document.querySelector('[aria-label="发送消息"],#yuanbao-send-btn,[data-testid="chat_input_send_button"]')
            .addEventListener('click', () => {
              window.recordClick();
              history.replaceState({}, '', '${chat}fixture');
              document.body.insertAdjacentHTML('beforeend','<section id="fixture" role="dialog">模拟人工安全验证</section>');
            });
        </script>`,
      }));
      return ctx;
    }, 13_000, 3000, true);
    const api = await createWorker('test', {
      platform, ready: async () => false, ask: async () => failure('unexpected_root_access'),
    }, profiles);
    try {
      await api.listen(0, '127.0.0.1');
      const url = await api.getUrl();
      const workers = workerClient('test', { qwen: undefined, doubao: undefined, yuanbao: undefined, [platform]:url });
      const ask = (step: typeof initial, prompt = question) => workers.ask(platform, prompt, signal(), profile, step);
      assert.equal((await fetch(url + '/takeover', { method:'POST' })).status, 401);
      assert.equal((await workers.login(platform, profile, { action:'start' })).error, 'worker_http_400');
      assert.equal((await ask(resume)).error, 'continuation_lost');
      assert.equal(opened, 0);
      assert.equal((await ask(initial)).error, 'login_after_send', platform);
      const page = ctx.pages()[0];
      const live = await workers.openLive(platform, profile);
      assert.deepEqual(live, { state:'login' });
      assert.ok(profiles.isLive(profile));
      assert.equal(profiles.isLive('a'.repeat(64)), false);
      assert.equal((await ask(resume)).error, 'manual_control');
      assert.equal((await ask({ ...initial, key:'unrelated' })).error, 'manual_control');
      assert.equal((await workers.login(platform, profile, { action:'disconnect' })).state, 'busy');
      // Fixture-only transition. No real website or verification is contacted.
      await page.locator('#fixture').evaluate(el => el.remove());
      assert.equal((await workers.status(platform, signal(), profile)).state, 'loading');
      await sleep(5200);
      assert.equal((await workers.status(platform, signal(), profile)).state, 'ready');
      assert.equal((await ask(initial)).error, 'manual_control');
      assert.equal((await workers.closeLive(platform, profile)).state, 'idle');
      assert.equal(profiles.isLive(), false);
      assert.equal((await ask({ ...resume, key:'unrelated' })).error, 'continuation_lost');
      assert.equal((await ask(resume, '其他题目')).error, 'continuation_lost');
      await page.evaluate(path => history.replaceState({}, '', path), chat + 'other');
      assert.equal((await ask(resume)).error, 'continuation_lost');
      await page.evaluate(path => history.replaceState({}, '', path), chat + 'fixture');
      const result = await ask(resume);
      assert.equal(result.answer_status, 'completed', platform + ': ' + result.error);
      assert.equal(result.search_status, 'verified');
      assert.ok(result.answer.trim() && result.sources.length);
      if (platform === 'qwen') {
        // A human can also take over while Playwright is polling for a late
        // reply. Routine status checks must not close or change that page.
        const toolbar = page.locator('[data-answer-feedback-toolbar]');
        await toolbar.evaluate(el => el.setAttribute('hidden', ''));
        const waiting = ask(resume);
        await sleep(300);
        assert.equal((await workers.status(platform, signal(), profile)).state, 'busy');
        assert.equal((await workers.openLive(platform, profile)).state, 'ready');
        assert.equal((await waiting).error, 'manual_control_after_send');
        assert.equal((await workers.status(platform, signal(), profile)).state, 'ready');
        assert.ok(profiles.isLive(profile));
        assert.equal(ctx.pages()[0], page);
        await toolbar.evaluate(el => el.removeAttribute('hidden'));
        await workers.closeLive(platform, profile);
        assert.equal((await ask(resume)).answer, result.answer);

        // The operator chose a regenerated answer in the same conversation.
        // The source panel can briefly contain cards from both versions.
        assert.equal((await workers.openLive(platform,profile)).state,'ready');
        await page.evaluate(()=>{
          const old = document.querySelector('[data-chat-answers-wrap="id-1"]')!;
          const updated = old.cloneNode(true) as HTMLElement;
          updated.querySelector('.qk-markdown')!.textContent = '模拟重试后的新回答';
          updated.querySelector('button')!.id = 'reference-link-anchor-regenerated';
          old.replaceWith(updated);
          const source = document.createElement('div');
          source.dataset.c='refer_panel';
          source.dataset.d='card';
          source.dataset.clickExtra=JSON.stringify({req_id:'regenerated',ref_url:'https://new.example/',title:'新一轮来源'});
          source.textContent='新一轮来源';
          document.querySelector('#panel')!.append(source);
        });
        assert.equal((await ask(resume)).error,'manual_control');
        await workers.closeLive(platform,profile);
        const regenerated=await ask(resume);
        assert.equal(regenerated.answer,'模拟重试后的新回答');
        assert.equal(regenerated.search_status,'verified');
        assert.deepEqual(regenerated.sources.map(source=>source.url),['https://new.example/']);
      }
      assert.equal(ctx.pages().length, 1);
      assert.equal(ctx.pages()[0], page);
      assert.equal(opened, 1);
      assert.equal(sent, 1);
      await page.close();
      assert.equal((await ask(resume)).error, 'continuation_lost');
      assert.equal((await workers.status(platform, signal(), profile)).state, 'offline');
      assert.equal(ctx.pages().length, 0);
      assert.equal(sent, 1);
    } finally {
      await api.close();
      await rm(root, { recursive:true, force:true });
    }
  }));
});

test('千问已提交超时保留原题绑定，问题卡卸载后仍可读取同一回答且绝不重发', { timeout: 20_000 }, async t => {
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  await ctx.route('**/*', route => route.fulfill({ contentType:'text/html; charset=utf-8',
    body: qwen + '<script>document.body.dataset.interrupt="yes"</script>',
  }));
  const session = new BrowserSession('qwen', ctx, 4600);
  await session.start();
  const timedOut = await session.ask(question, initial);
  assert.equal(timedOut.error, 'timeout');
  assert.equal(timedOut.answer_status, 'partial');
  const page = ctx.pages()[0];
  await page.evaluate(() => {
    document.querySelector('[data-chat-question-wrap]')!.remove();
    document.querySelector('[data-chat-answers-wrap="id-1"]')!.innerHTML =
      '<div class="qk-markdown">完整模拟结果</div><div data-answer-feedback-toolbar="true">反馈</div>' +
      '<button id="reference-link-anchor-now" onclick="panel.hidden=false">1 篇来源</button>';
  });
  const result = await session.ask(question, resume);
  assert.equal(result.answer_status, 'completed');
  assert.equal(result.answer, '完整模拟结果');
  assert.equal(result.search_status, 'verified');
  // Even an accidental repeat of the first call with the same key is read-only.
  assert.equal((await session.ask(question, initial)).answer, result.answer);
  assert.equal(ctx.pages()[0], page);
  assert.equal(await page.locator('body').getAttribute('data-sent'), '1');
});
