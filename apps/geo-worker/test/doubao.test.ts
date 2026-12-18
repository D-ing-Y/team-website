import { strict as assert } from 'node:assert';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { askWeb, isReady } from '../../../packages/shared/web/index.js';
import { homes, loginFrame, loginState, restrictNavigation } from '../../../packages/shared/web/login.js';
import { extractSearch } from '../../../packages/shared/web/sources.js';
import { doubao } from '../../../packages/shared/testing/web-pages.js';
import { classic } from '../platforms/classic.js';
import type { NativeContext } from '../platforms/adapter.js';

let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' }); });
after(async () => { await browser?.close(); });

async function fixture(run: (page: Page) => Promise<void>, html = doubao) {
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  try {
    await page.context().route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
    await restrictNavigation('doubao', page.context());
    await page.goto(homes.doubao);
    await run(page);
  } finally {
    await page.context().close();
  }
}

const send = (page: Page, question = '测试问题') => askWeb('doubao', page, question, AbortSignal.timeout(8500));
const sends = (page: Page) => page.locator('body').getAttribute('data-sent');

test('豆包访客编辑器不代表登录。登录页只在验证前可见，禁止透传操作到聊天区', async () => {
  const guest = '<button data-testid="to_login_button" onclick="dialog.hidden=false">登录</button>' +
    '<section id="dialog" data-testid="login_content" hidden>使用豆包或飞书账号登录</section>';
  await fixture(async page => {
    assert.equal(await isReady('doubao', page), false);
    assert.equal((await send(page)).answer_status, 'needs_login');
    const profile = 'a'.repeat(64);
    const login = await loginFrame('doubao', page, { action: 'start', profile });
    assert.equal(login.state, 'login');
    assert.match(login.image || '', /^data:image\/jpeg;base64,/);
    assert.ok(await page.locator('#dialog').isVisible());
    const box = await page.getByTestId('chat_input_send_button').boundingBox();
    assert.ok(box);
    const res = await loginFrame('doubao', page, { action: 'click', profile, x: box.x + 2, y: box.y + 2 });
    assert.equal(res.error, 'input_blocked');
    assert.equal(await sends(page), null);
    await page.locator('#dialog,[data-testid="to_login_button"]').evaluateAll(nodes => nodes.forEach(n => n.remove()));
    assert.equal(await loginState('doubao', page), 'ready');
    assert.deepEqual(await loginFrame('doubao', page, { action: 'frame', profile }), { state: 'ready' });
  }, guest + doubao);
});

test('豆包从工作和专家模式切回对话和快速，同题两次均独立且原样发送', async () => {
  await fixture(async page => {
    await page.evaluate(() => {
      document.getElementById('chatMode')!.innerText = '工作';
      document.getElementById('model')!.innerText = '专家';
      document.body.dataset.sources = 'yes';
    });
    for (const n of [1, 2]) {
      const question = '第一行\n第二行 <原文>';
      const result = await send(page, question);
      assert.equal(result.answer_status, 'completed', JSON.stringify(result));
      assert.equal(result.answer, '测试回答 ' + n);
      assert.equal(result.search_status, 'verified', JSON.stringify(result));
      assert.equal(result.search_evidence, 'source_panel');
      assert.deepEqual(result.sources, [{ url: 'https://current.example/article', title: '本轮资料', site: '测试站' }]);
      assert.equal(await sends(page), String(n));
      assert.equal(await page.locator('body').getAttribute('data-prompt'), question);
      assert.equal(await page.locator('#model').innerText(), '快速');
      assert.equal(await page.locator('#chatMode').innerText(), '对话');
    }
  });
});

test('豆包旧输入框，回答中出现搜索字样和模型提供的链接，仍保留回答并标为未验证', async () => {
  await fixture(async page => {
    await page.evaluate(() => { document.body.dataset.fake = 'yes'; });
    const result = await send(page);
    assert.equal(result.answer_status, 'completed', JSON.stringify(result));
    assert.match(result.answer, /测试回答/);
    assert.equal(result.search_status, 'unverified');
    assert.equal(result.search_evidence, null);
    assert.deepEqual(result.sources, []);
    assert.equal(await sends(page), '1');
  }, doubao.replace('<div class="tiptap ProseMirror" contenteditable="true"></div>', '<textarea data-testid="chat_input_input"></textarea>'));
});

test('豆包原生窗口先显示原题再要求验证，交还后只读同一轮', async () => {
  await fixture(async page => {
    const adapter = classic('doubao');
    await page.evaluate(() => { document.body.dataset.login = 'yes'; });
    let binding: NativeContext['binding'];
    const ctx: NativeContext = {
      page, question:'虚构园活动', resume:false, signal:AbortSignal.timeout(10000),
      beforeSend() {}, saveAnswer() {}, bind(url,turn) { binding={url,turn}; },
    };
    assert.equal((await adapter.ask(ctx)).error,'login_after_send');
    assert.equal(binding?.turn,'/chat/1#1');
    await page.evaluate(() => {
      document.querySelector('[data-testid=login_content]')!.remove();
      document.getElementById('stop')!.hidden = true;
      document.querySelector('.flow-markdown-body')!.textContent = '原题恢复';
      document.querySelector('[data-message-id]')!.insertAdjacentHTML('beforeend','<button data-testid="copy_message">复制</button>');
    });
    const out = await adapter.ask({...ctx,binding,resume:true});
    assert.equal(out.answer,'原题恢复');
    assert.equal(out.search_status,'unverified');
    assert.equal(await sends(page),'1');
  });
});

test('豆包发送后出现验证，不自动重发', async () => {
  await fixture(async page => {
    await page.evaluate(() => { document.body.dataset.login = 'yes'; });
    const result = await send(page);
    assert.equal(result.error, 'login_after_send');
    assert.equal(result.answer_status, 'needs_login');
    assert.equal(await sends(page), '1');
  });
});

for (const scenario of ['interrupt', 'mismatch', 'keepStop']) {
  test('豆包未完成或非本轮回答不得计入成功 ' + scenario, async () => {
    await fixture(async page => {
      await page.evaluate(key => { document.body.dataset[key] = 'yes'; }, scenario);
      const controller = new AbortController();
      const pending = askWeb('doubao', page, '原题', controller.signal);
      await page.locator('body[data-sent="1"]').waitFor({ timeout: 5000 });
      await page.waitForTimeout(1250);
      controller.abort();
      const result = await pending;
      assert.equal(result.answer_status, 'partial');
      assert.equal(result.error, 'timeout');
      assert.equal(result.search_status, 'unverified');
      if (scenario === 'mismatch') assert.equal(result.answer, '');
      else assert.ok(result.answer);
      assert.equal(await sends(page), '1');
    });
  });
}

test('豆包区分平台搜索失败和搜索完成，忽略不属于本轮的旧面板', async () => {
  const html = '<div id="turn"><span data-testid="search_result">已搜索了 5 个网页</span></div>' +
    '<aside data-testid="reference_panel"><a href="https://unrelated.example">旧来源</a></aside>';
  await fixture(async page => {
    const read = () => extractSearch('doubao', page, page.locator('#turn'), AbortSignal.timeout(2000));
    assert.deepEqual(await read(), { search_status: 'verified', search_evidence: 'search_completed', sources: [] });
    const badge = page.getByTestId('search_result');
    await badge.evaluate(el => { el.textContent = '联网搜索失败'; });
    assert.equal((await read()).search_status, 'failed');
    await badge.evaluate(el => { el.textContent = '参考资料'; });
    assert.equal((await read()).search_status, 'unverified');
  }, html);
});

const welcome = '<div data-testid="flow_chat_guidance_page">欢迎</div>';
const freshChat = doubao.replace('<section data-testid="send_message">旧提问</section>', '');

test('豆包登录后已在空白欢迎页，新对话继承禁用状态，跳过点击且只发送一次', async () => {
  const html = welcome + freshChat
    .replace('<div data-testid="create_conversation_button">', '<div role="button" aria-disabled="true"><div data-testid="create_conversation_button">')
    .replace('>新对话</div></div>', '>新对话</div></div></div>');
  await fixture(async page => {
    const button = page.getByTestId('create_conversation_button').getByRole('button');
    assert.equal(await button.isEnabled(), false);
    await button.evaluate(el => el.setAttribute('onclick', "document.body.dataset.clicked='yes'"));
    const result = await send(page);
    assert.equal(result.answer_status, 'completed', result.error ?? '');
    assert.equal(await page.locator('body').getAttribute('data-clicked'), null);
    assert.equal(await sends(page), '1');
  }, html);
});

test('豆包侧栏新对话被禁用时使用仍可点击的顶部按钮，只发一次', async () => {
  const html = doubao
    .replace('<div data-testid="create_conversation_button">', '<div aria-disabled="true" data-testid="create_conversation_button">')
    .replace('<section data-testid="chat_input">', '<button data-testid="create_conversation_button" onclick="document.body.dataset.opened=1;thread.replaceChildren();history.replaceState({},\'\',\'/chat/\')">新对话</button><section data-testid="chat_input">');
  await fixture(async page => {
    const result = await send(page);
    assert.equal(result.answer_status,'completed');
    assert.equal(await page.locator('body').getAttribute('data-opened'),'1');
    assert.equal(await sends(page),'1');
  }, html);
});

test('豆包欢迎区仍有旧消息时必须先实际新建会话', async () => {
  await fixture(async page => {
    await page.getByTestId('create_conversation_button').evaluate(el => {
      el.addEventListener('click', () => { document.body.dataset.clicked = 'yes'; });
    });
    const result = await send(page);
    assert.equal(result.answer_status, 'completed', result.error ?? '');
    assert.equal(await page.locator('body').getAttribute('data-clicked'), 'yes');
    assert.equal(await sends(page), '1');
  }, welcome + doubao);
});

test('豆包有草稿且点击后仍未清空，不覆盖原文、不发送', async () => {
  await fixture(async page => {
    const editor = page.locator('[contenteditable]');
    await editor.fill('原有草稿');
    await page.getByTestId('create_conversation_button').getByRole('button').evaluate(el => el.removeAttribute('onclick'));
    const result = await send(page);
    assert.equal(result.error, 'new_chat_failed');
    assert.equal(await editor.innerText(), '原有草稿');
    assert.equal(await sends(page), null);
  }, welcome + freshChat);
});

const toolCard = (url: string, title: string) =>
  '<a href="' + url + '" data-thinking-box-tool-call="true" data-tool-call-item-id="item">' +
    '<span>1.</span><div>' + title + '</div></a>';

test('豆包组合搜索提示展开本轮来源，等待分批渲染，过滤序号、重复、旧轮次和正文链接', async () => {
  const html = `
    <div data-testid="reference_panel">${toolCard('https://old.example/', '历史资料')}</div>
    <section id="turn" data-message-id="this">
      <div data-copy-ignore hidden id="summary" onclick="list.hidden=false; setTimeout(()=>later.hidden=false,750)">
        <div>搜索 4 个关键词，参考 2 篇资料</div></div>
      <div data-testid="message_text_content">${toolCard('https://body.example/', '生成网址')}</div>
      <div id="list" hidden>
        <div data-message-id="other">${toolCard('https://other.example/', '非本轮')}</div>
        ${toolCard('https://one.example/a', '第一篇资料')}
        ${toolCard('https://one.example/a', '重复资料')}
        ${toolCard('javascript:void(0)', '无效地址')}
        <a href="https://ordinary.example/">普通链接</a>
        <div hidden id="later">${toolCard('https://two.example/', '第二篇资料')}</div>
      </div>
    </section>
    <script>setTimeout(() => document.querySelector('#summary').hidden = false, 300)</script>`;
  await fixture(async page => {
    const result = await extractSearch('doubao', page, page.locator('#turn'), AbortSignal.timeout(7000), 1500);
    assert.deepEqual(result, {
      search_status: 'verified', search_evidence: 'source_panel',
      sources: [
        { url: 'https://one.example/a', title: '第一篇资料', site: 'one.example' },
        { url: 'https://two.example/', title: '第二篇资料', site: 'two.example' },
      ],
    });
  }, html);
});

test('豆包资料统计大于实际链接，保留可见来源，不再点击已展开的资料区', async () => {
  await fixture(async page => {
    const result = await extractSearch('doubao', page, page.locator('#turn'), AbortSignal.timeout(7000));
    assert.equal(result.search_evidence, 'source_panel');
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].title, '实有资料');
    assert.equal(await page.locator('body').getAttribute('data-clicked'), null);
  }, '<section id="turn"><div data-copy-ignore onclick="document.body.dataset.clicked=1">搜索 4 个关键词，参考 20 篇资料</div>'
    + toolCard('https://one.example/', '实有资料') + '</section>');
});

test('豆包搜索记录无可提取链接时仍保留真实搜索证据', async () => {
  await fixture(async page => {
    const result = await extractSearch('doubao', page, page.locator('#turn'), AbortSignal.timeout(7000));
    assert.deepEqual(result, { search_status: 'verified', search_evidence: 'search_completed', sources: [] });
  }, '<section id="turn"><button data-copy-ignore disabled>搜索2个关键词,参考了3篇资料</button></section>');
});

test('豆包正文、外部链接及非本轮的组合提示均不算搜索证据', async () => {
  const hint = '<div data-copy-ignore>搜索 4 个关键词，参考 20 篇资料</div>';
  await fixture(async page => {
    const result = await extractSearch('doubao', page, page.locator('#turn'), AbortSignal.timeout(2000));
    assert.deepEqual(result, { search_status: 'unverified', search_evidence: null, sources: [] });
  }, hint + '<section id="turn"><div class="md-box-root">' + hint + toolCard('https://body.example/', '正文') +
    '</div><a href="https://outside.example/">' + hint + '</a></section>');
});

async function simulateRoute(page: Page, from: string, to: string, replaceAnswer = false) {
  await page.evaluate(({from,to,replaceAnswer})=>{
    document.body.dataset.sources='yes';
    const submit=document.querySelector('[data-testid="chat_input_send_button"]')!;
    submit.addEventListener('click',()=>{
      history.replaceState({},'',from);
      setTimeout(()=>{
        if (replaceAnswer) {
          const old=document.querySelector('#thread')!;
          const copy=old.cloneNode(true) as HTMLElement;
          copy.lastElementChild!.setAttribute('data-message-id','different');
          old.replaceWith(copy);
        }
        history.replaceState({},'',to);
      },550);
    });
  },{from,to,replaceAnswer});
}

test('豆包临时会话切换到正式地址，原题和回复未变，继续采集且只发一次', async () => {
  await fixture(async page => {
    await simulateRoute(page,'/chat/local_abc','/chat/1234567890');
    const result=await send(page);
    assert.equal(result.answer_status,'completed',result.error ?? '');
    assert.equal(result.search_status,'verified');
    assert.equal(result.answer,'测试回答 1');
    assert.equal(await sends(page),'1');
  });
});

test('豆包进入另一条正式对话，即使问题相同也不能认领回答', async () => {
  await fixture(async page => {
    await simulateRoute(page,'/chat/1234567890','/chat/9876543210');
    assert.equal((await send(page)).error,'continuation_lost');
    assert.equal(await sends(page),'1');
  });
});

test('豆包临时地址跳转后题目相同但消息已被替换，拒绝串题', async () => {
  await fixture(async page => {
    await simulateRoute(page,'/chat/local_abc','/chat/1234567890',true);
    assert.equal((await send(page)).error,'continuation_lost');
    assert.equal(await sends(page),'1');
  });
});

test('豆包临时消息卸载后同页挂载正式消息，等待原题和来源，不另发问题',async()=>{
  await fixture(async page=>{
    await page.evaluate(()=>{
      document.body.dataset.sources='yes';
      document.querySelector('[data-testid="chat_input_send_button"]')!.addEventListener('click',()=>{
        history.replaceState({},'','/chat/local_draft');
        const thread=document.querySelector('#thread')!;
        thread.lastElementChild!.setAttribute('data-message-id','local_answer');
        setTimeout(()=>{
          const next=thread.cloneNode(true) as HTMLElement;
          next.lastElementChild!.setAttribute('data-message-id','12345678');
          thread.replaceChildren();
          history.replaceState({},'','/chat/1234567890');
          setTimeout(()=>thread.replaceWith(next),650);
        },650);
      });
    });
    const result=await send(page);
    assert.equal(result.answer_status,'completed',result.error ?? '');
    assert.equal(result.search_status,'verified');
    assert.equal(await sends(page),'1');
  });
});

test('豆包点击回执丢失，仅凭新会话中唯一的原题续读，不重发', async t => {
  await fixture(async page => {
    const adapter = classic('doubao');
    let binding: NativeContext['binding'];
    const ctx: NativeContext = {
      page, question:'虚构园雨后活动', resume:false, signal:AbortSignal.timeout(10000),
      beforeSend() {}, saveAnswer() {}, bind(url,turn) { binding={url,turn}; },
    };
    const button = page.getByTestId('chat_input_send_button');
    const click = button.click;
    t.mock.method(Object.getPrototypeOf(button), 'click', async function(this: typeof button, opts: Parameters<typeof click>[0]) {
      const submit = !opts?.trial && await this.getAttribute('data-testid') === 'chat_input_send_button';
      await click.call(this, opts);
      if (submit) throw Error('click ack lost');
    });
    assert.equal((await adapter.ask(ctx)).error,'send_uncertain');
    assert.ok(binding);
    const result = await adapter.ask({...ctx,binding,resume:true});
    assert.equal(result.answer, '测试回答 1');
    assert.equal(await sends(page),'1');
    await page.evaluate(()=>{document.body.dataset.mismatch='yes';});
    binding=undefined;
    assert.equal((await adapter.ask(ctx)).error,'send_uncertain');
    assert.equal(binding,undefined);
    assert.equal(await sends(page),'2');
  });
});
