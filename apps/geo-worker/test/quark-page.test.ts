import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';
import { envelope, QuarkBridge } from '../../../packages/shared/quark/bridge.js';

// No sidebar or new-chat button. Only a real navigation returns to an empty editor.
const entry = 'https://www.qianwen.com/quarkchat';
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
  root.innerHTML =
    '<div data-chat-question-wrap="t'+id+'"><div class="question-text-card"></div></div>' +
    '<section data-chat-answers-wrap="t'+id+'"><article class="qk-markdown">本轮正文 '+id+'</article>' +
    '<button data-answer-feedback-toolbar="true">完成</button>' +
    '<button id="reference-link-anchor-r'+id+'"><span>1篇来源</span></button></section><aside></aside>';
  root.querySelector('.question-text-card').innerText = sessionStorage.question;
  const anchor = root.querySelector('section button[id]'), panel = root.querySelector('aside');
  if (sessionStorage.noSources === id) {
    anchor.remove();
    return;
  }
  anchor.onclick = () => {
    // The wrong turn and the duplicate URL must not contribute to this answer.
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
  const visits:string[] = [];
  await page.route('**/*', route => {
    if (route.request().isNavigationRequest()) visits.push(route.request().url());
    return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
  });
  const extension = await readFile('quark/page.js','utf8');
  // Every document gets a fresh extension instance and document ID, including manual reloads.
  await page.addInitScript({content:`
    window.addEventListener('DOMContentLoaded', () => {
      const id = crypto.randomUUID();
      const chrome = {runtime:{sendMessage: event => window.exchange(id,event)}};
      ${extension}
    }, {once:true});
  `});
  await page.goto(entry);
  const ask = async (key:string, resume = false) => {
    const end = Date.now()+5000;
    while (!(resume ? bridge.control('close') : bridge.status()).ready && Date.now()<end) await wait(50);
    assert.ok(bridge.status().ready,JSON.stringify({state:bridge.status(),errors}));
    return bridge.ask('虚构展馆怎样介绍月相？',{key,resume},16000,new AbortController().signal);
  };
  const sent = () => page.evaluate(() => Number(sessionStorage.sent));
  return {ask,page,bridge,events,errors,sent,visits};
}

test('夸克扩展通过专用入口连续发送同题，并按当轮来源标识过滤、去重', {timeout:50000}, async t => {
  const {ask,events,errors,sent,visits} = await fixture(t);
  for (const n of [1,2]) {
    const result = await ask('test:qwen:'+n);
    assert.equal(result.answer_status,'completed',JSON.stringify({result,events,errors}));
    assert.equal(result.answer,'本轮正文 '+n);
    assert.equal(result.search_status,'verified');
    assert.deepEqual(result.sources.map(s => s.url),['https://source.example/r'+n]);
  }
  assert.equal(await sent(),2);
  assert.deepEqual(visits,[entry,entry]);
  assert.equal(events.filter(m => m==='boundary').length,2);
  assert.deepEqual(errors,[]);
});

test('无来源时保留完整正文，不刷新、不重发，下一题仍可独立采集', {timeout:50000}, async t => {
  const {ask,page,events,errors,sent,visits} = await fixture(t);
  await page.evaluate(() => { sessionStorage.noSources = '1'; });
  const first = await ask('test:qwen:1');
  assert.equal(first.answer_status,'completed',JSON.stringify({first,events,errors}));
  assert.equal(first.answer,'本轮正文 1');
  assert.equal(first.search_status,'unverified');
  assert.equal(first.search_evidence,null);
  assert.deepEqual(first.sources,[]);
  assert.equal(page.url(),entry+'/job1');
  assert.deepEqual(visits,[entry]);
  assert.equal(await sent(),1);
  const next = await ask('test:qwen:2');
  assert.equal(next.answer,'本轮正文 2');
  assert.equal(next.search_status,'verified');
  assert.deepEqual(next.sources.map(s => s.url),['https://source.example/r2']);
  assert.deepEqual(visits,[entry,entry]);
  assert.equal(await sent(),2);
  assert.equal(events.filter(m => m==='boundary').length,2);
  assert.deepEqual(errors,[]);
});

test('夸克扩展发送后遇验证暂停，原页重载交还后只读同轮，不重发', {timeout:50000}, async t => {
  const {ask,page,bridge,events,errors,sent,visits} = await fixture(t,true);
  const key = 'test:qwen:0';
  assert.equal((await ask(key)).answer_status,'needs_login');
  assert.equal(bridge.status().reason,'verification');
  assert.equal(await page.locator('#captcha').isVisible(),true);
  assert.ok(!events.includes('result'));
  // Simulate a completed human handoff that replaces the document at the same URL.
  await page.reload();
  const resumed = await ask(key,true);
  assert.equal(resumed.answer,'本轮正文 1',JSON.stringify({resumed,events,errors}));
  assert.equal(resumed.search_status,'verified');
  assert.equal(events.filter(m => m==='boundary').length,1);
  assert.equal(await sent(),1);
  assert.deepEqual(visits,[entry,entry+'/job1']);
  assert.deepEqual(errors,[]);
});

test('从快速切换到指定的 Max 后发题，按本轮搜索标记与正文完成时间回传测量值', {timeout:30000}, async t => {
  const {page,bridge,events,errors,sent} = await fixture(t);
  await page.evaluate(() => {
    const send = document.querySelector<HTMLButtonElement>('.submit-button')!;
    const model = document.createElement('button');
    model.textContent = '快速';
    model.onclick = () => {
      const option = document.createElement('button');
      option.setAttribute('role','menuitem');
      option.textContent = 'Qwen3.8-Max';
      option.onclick = () => {
        model.textContent = option.textContent;
        option.remove();
      };
      document.body.append(option);
    };
    document.body.append(model);
    send.addEventListener('click', () => {
      sessionStorage.modelAtSend = model.innerText;
    }, {capture:true});
    send.addEventListener('click', () => {
      document.querySelector('[data-chat-answers-wrap]')!.insertAdjacentHTML('afterbegin','<span>正在搜索</span>');
    });
  });
  const end = Date.now()+5000;
  while (bridge.status().model !== 'quick' && Date.now()<end) await wait(50);
  assert.equal(bridge.status().model,'quick');
  const result = await bridge.ask('虚构展馆怎样介绍月相？',{key:'test:qwen:max',resume:false},
    16000,new AbortController().signal,'max');
  assert.equal(result.answer_status,'completed',JSON.stringify({result,events,errors}));
  assert.equal(await page.evaluate(() => sessionStorage.modelAtSend),'Qwen3.8-Max');
  assert.equal(result.answer,'本轮正文 1');
  assert.ok('measurement' in result);
  const measurement = result.measurement as {model:string;searchIndicator:boolean;answerMs:number;elapsedMs:number};
  assert.equal(measurement.model,'max');
  assert.equal(measurement.searchIndicator,true);
  assert.ok(measurement.answerMs>0 && measurement.answerMs<=measurement.elapsedMs);
  assert.equal(events.filter(m => m==='boundary').length,1);
  assert.equal(await sent(),1);
  assert.deepEqual(errors,[]);
});
