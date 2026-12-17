import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';
import { envelope, QuarkBridge } from '../src/quark/bridge.js';

// A local SPA with two copies of the sidebar. Opening the sources hides both.
// Its stale card and duplicate URL must not contribute to either answer.
const html = `<!doctype html><meta charset="utf-8"><main></main>
<script>
const root = document.querySelector('main');
function editor() {
  root.innerHTML = '<div data-slate-editor="true" role="textbox" contenteditable="true" style="min-height:32px"></div>' +
    '<button class="submit-button search-bar-voice-input-icon active">语音</button>';
  const input = root.querySelector('div'), button = root.querySelector('button');
  input.onpaste = event => {
    event.preventDefault();
    input.innerText = event.clipboardData.getData('text/plain');
    button.className = 'submit-button active';
    button.innerText = '发送';
  };
  button.onclick = () => {
    sessionStorage.sent = Number(sessionStorage.sent || 0) + 1;
    sessionStorage.question = input.innerText;
    history.pushState(null, '', '/quarkchat/job' + sessionStorage.sent);
    render();
  };
}
function render() {
  const id = sessionStorage.sent;
  root.innerHTML = '<button style="opacity:0;position:absolute;left:400px">发起新对话</button>' +
    '<button id="fresh">发起新对话</button>' +
    '<div data-chat-question-wrap="t'+id+'"><div class="question-text-card"></div></div>' +
    '<section data-chat-answers-wrap="t'+id+'"><article class="qk-markdown">本轮正文 '+id+'</article>' +
    '<button data-answer-feedback-toolbar="true">完成</button>' +
    '<button id="reference-link-anchor-r'+id+'"><span>1篇来源</span></button></section><aside></aside>';
  root.querySelector('.question-text-card').innerText = sessionStorage.question;
  const fresh = root.querySelector('#fresh'), panel = root.querySelector('aside');
  fresh.onclick = () => {
    if (panel.childElementCount) throw Error('来源栏遮挡新对话按钮');
    sessionStorage.opened = Number(sessionStorage.opened || 0) + 1;
    history.pushState(null, '', '/quarkchat');
    editor();
  };
  root.querySelector('section button[id]').onclick = () => {
    if (panel.childElementCount) {
      panel.replaceChildren();
      fresh.style.opacity = '1';
      return;
    }
    fresh.style.opacity = '0';
    for (const key of ['stale', 'r' + id, 'r' + id]) {
      const card = document.createElement('div');
      card.dataset.c = 'refer_panel';
      card.dataset.d = 'card';
      card.innerText = '模拟来源';
      card.dataset.clickExtra = JSON.stringify({req_id:key, title:'来源 '+key, url:'https://source.example/'+key});
      panel.append(card);
    }
  };
}
if (location.pathname === '/quarkchat') editor(); else render();
</script>`;

async function fixture(t:TestContext, interrupt = false) {
  const browser = await chromium.launch({headless:process.env.TEST_HEADED !== '1'});
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:'block'});
  const bridge = new QuarkBridge();
  t.after(() => bridge.onModuleDestroy());
  const client = randomUUID();
  const events:string[] = [];
  const errors:string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.exposeFunction('exchange', async (documentId:string, message:unknown) => {
    const parsed = envelope.parse({client,document:documentId,event:message});
    const {event} = parsed;
    if (event.kind !== 'poll') events.push(event.kind);
    const reply = bridge.exchange(parsed);
    if (event.kind === 'bound' && interrupt) {
      interrupt = false;
      await page.evaluate(() => {
        document.body.insertAdjacentHTML('beforeend','<div id="captcha">模拟安全验证</div>');
      });
    }
    return reply;
  });
  await page.route('**/*', route => route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  const extension = await readFile('quark/page.js','utf8');
  async function attach() {
    // Keep the message transport local while exercising the real content script and bridge.
    await page.addScriptTag({content:`{
      const chrome = {runtime:{sendMessage: event => window.exchange('${randomUUID()}',event)}};
      ${extension}
    }`});
  }
  await page.goto('https://www.qianwen.com/quarkchat');
  await attach();
  const ask = async (key:string, resume = false) => {
    const end = Date.now()+5000;
    while (!(resume ? bridge.control('close') : bridge.status()).ready && Date.now()<end) await wait(50);
    assert.ok(bridge.status().ready,JSON.stringify({state:bridge.status(),errors}));
    return bridge.ask('虚构展馆怎样介绍月相？',{key,resume},16000,new AbortController().signal);
  };
  const counts = () => page.evaluate(() => [Number(sessionStorage.sent),Number(sessionStorage.opened || 0)]);
  return {ask,attach,page,bridge,events,errors,counts};
}

test('夸克扩展连续同题切换新对话，并按当轮来源标识过滤、去重', {timeout:50000}, async t => {
  const {ask,events,errors,counts} = await fixture(t);
  for (const n of [1,2]) {
    const result = await ask('test:qwen:'+n);
    assert.equal(result.answer_status,'completed',JSON.stringify({result,events,errors}));
    assert.equal(result.answer,'本轮正文 '+n);
    assert.equal(result.search_status,'verified');
    assert.deepEqual(result.sources.map(s => s.url),['https://source.example/r'+n]);
  }
  assert.deepEqual(await counts(),[2,1]);
  assert.equal(events.filter(m => m==='boundary').length,2);
  assert.deepEqual(errors,[]);
});

test('夸克扩展发送后遇验证暂停，原页重载交还后只读同轮，不重发', {timeout:50000}, async t => {
  const {ask,attach,page,bridge,events,errors,counts} = await fixture(t,true);
  const key = 'test:qwen:0';
  assert.equal((await ask(key)).answer_status,'needs_login');
  assert.equal(bridge.status().reason,'verification');
  assert.equal(await page.locator('#captcha').isVisible(),true);
  assert.ok(!events.includes('result'));
  // Simulate a completed human handoff that replaces the document at the same URL.
  await page.reload();
  await attach();
  const resumed = await ask(key,true);
  assert.equal(resumed.answer,'本轮正文 1',JSON.stringify({resumed,events,errors}));
  assert.equal(resumed.search_status,'verified');
  assert.equal(events.filter(m => m==='boundary').length,1);
  assert.deepEqual(await counts(),[1,0]);
  assert.deepEqual(errors,[]);
});
