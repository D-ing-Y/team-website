import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { BrowserSession } from '../src/browser.js';
import { askWeb, readWebAnswer, type WebTurn } from '../src/web/index.js';
import { homes } from '../src/web/login.js';
import { doubao, qwen, yuanbao } from './web-pages.js';
import { webPlatformSchema } from '../src/types.js';

const prompt = '虚构的展馆如何介绍日食？';
const markup = { doubao, qwen, yuanbao };
const setup = `<script>
  document.body.dataset.sources = 'yes';
  document.querySelector('[aria-label="发送消息"],#yuanbao-send-btn,[data-testid="chat_input_send_button"]')
    .addEventListener('click', () => {
      history.replaceState({}, '', '/chat/local_test');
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
      contentType:'text/html; charset=utf-8', body:markup[platform]+setup,
    }));
    await page.goto(homes[platform]);
    let binding!: WebTurn;
    let completed = false;
    const pending = askWeb(platform, page, prompt, AbortSignal.timeout(15000), state => { binding = state; })
      .then(result => { completed = true; return result; });
    await page.waitForURL('**/chat/local_test',{timeout:6500});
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
    await page.evaluate(()=>history.replaceState({},'','/chat/different'));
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
      contentType:'text/html; charset=utf-8',body:markup[platform]+setup+`<script>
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
    const pages=new Set();
    for (const key of ['1','2']) {
      const initial=await session.ask(prompt,{key,resume:false});
      assert.equal(initial.error,'login_after_send',platform);
      const [page]=ctx.pages();
      pages.add(page);
      assert.equal(ctx.pages().length,1);
      await page.evaluate(k=>{
        history.replaceState({},'','/chat/123456'+k);
        document.querySelector('#gate')!.remove();
      },key);
      assert.equal((await session.userState()).state,'loading');
      await page.waitForTimeout(5200);
      assert.equal((await session.userState()).state,'ready');
      const result=await session.ask(prompt,{key,resume:true});
      assert.equal(result.answer_status,'completed',platform+' '+result.error);
      assert.equal(result.search_status,'verified');
      assert.equal(ctx.pages()[0],page);
    }
    assert.equal(pages.size,2);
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
      contentType:'text/html; charset=utf-8',body:markup[platform]+setup.replace('/chat/local_test','/'),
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
    await page.evaluate(()=>history.replaceState({},'','/chat/12345678'));
    const resumed = await readWebAnswer(platform,page,prompt,AbortSignal.timeout(6500),binding);
    assert.equal(resumed.answer_status,'completed',platform);
    assert.equal(resumed.search_status,'verified');
    assert.equal(binding.address,'/chat/12345678');
    assert.equal(await page.locator('body').getAttribute('data-sent'),'1');
    await ctx.close();
  }));
});
