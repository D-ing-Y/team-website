import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { BrowserSession } from '../backend/browser.js';
import { homes, loginFrame, loginState, restrictNavigation } from '../../../packages/shared/web/login.js';

let browser: Browser;
before(async () => { browser = await chromium.launch({headless: process.env.TEST_HEADED !== '1'}); });
after(async () => { await browser?.close(); });

const profile = 'a'.repeat(64);
const home = homes.qwen;
const frame = { profile, action:'frame' } as const;
const verification = 'https://sec.qianwen.com/verify';
const chat = '<aside>虚构对话标题</aside><div contenteditable="true" data-slate-editor="true"></div>' +
  '<div data-chat-answers-wrap="one">虚构正文</div>';
const entry = (src: string) => chat +
  '<div role="dialog"><iframe title="图形验证" style="position:fixed;left:120px;top:80px;width:340px;height:220px;' +
  'border:8px solid;transform-origin:0 0;transform:scale(.75)" src="' + src + '"></iframe></div>';
const manual = '<button style="position:fixed;left:165px;top:110px;width:70px;height:40px" onclick="this.dataset.clicked=1">模拟确认</button>' +
  '<a href="https://example.invalid" style="position:fixed;left:80px;top:65px;width:68px;height:38px">外链</a>';

async function prepare(context: BrowserContext, src: string, fail?: 'network'|'server') {
  let homeLoads = 0;
  let embeddedLoads = 0;
  // Register the fake provider FIRST so every request hits the real policy.
  await context.route('**/*', route => {
    const root = route.request().url() === home;
    if (root) homeLoads++;
    else if (++embeddedLoads === 1 && fail === 'network') return route.abort('connectionfailed');
    else if (embeddedLoads === 1 && fail === 'server') return route.fulfill({status: 503, body:'暂不可用'});
    return route.fulfill({contentType:'text/html; charset=utf-8', body: root ? entry(src) : manual});
  });
  await restrictNavigation('qwen', context);
  const page = await context.newPage();
  await page.goto(home);
  return { page, counts: () => [homeLoads, embeddedLoads] };
}

for (const src of [verification, 'https://chat2-api.qianwen.com/_____tmd_____/punish?mock=1']) {
  test('千问官方验证文档仅限子框架，缩放和边框不影响手动点击 ' + new URL(src).host, async t => {
    const context = await browser.newContext({offline: true});
    t.after(() => context.close());
    const {page,counts} = await prepare(context, src);
    assert.deepEqual(counts(), [1,1]);
    assert.equal(await loginState('qwen', page), 'login');
    const result = await loginFrame('qwen',page,frame);
    assert.ok(result.image?.startsWith('data:image/jpeg;base64,'));
    const inner = page.frameLocator('iframe');
    const button = inner.getByRole('button');
    const box = (await button.boundingBox())!;
    const clicked = await loginFrame('qwen',page,{action:'click', profile,x:box.x+10,y:box.y+10});
    assert.equal(clicked.error, undefined);
    assert.equal(await button.getAttribute('data-clicked'), '1');
    const link = (await inner.getByRole('link').boundingBox())!;
    assert.equal((await loginFrame('qwen',page,{action:'click',profile,x:link.x+5,y:link.y+5})).error,'input_blocked');
    await assert.rejects(page.goto(src,{timeout:2000}));
    assert.deepEqual(counts(),[1,1]);
  });
}

for (const fail of ['network','server'] as const) {
  test('千问验证文档失败只手动重载原框架，不关闭对话，不重发问题 ' + fail, async t => {
    const context = await browser.newContext({offline:true});
    t.after(() => context.close());
    const {page, counts} = await prepare(context,verification,fail);
    const session = new BrowserSession('qwen',context,5000,true);
    for (const action of ['start','frame','frame'] as const) {
      const response = await session.login({action, profile});
      assert.deepEqual(response,{state:'login',error:fail==='server'?'verification_unavailable':'verification_network'});
      assert.equal(await session.ready(),false);
    }
    assert.deepEqual(counts(),[1,1]);
    const result = await session.login({action:'refresh',profile});
    assert.equal(result.error,'verification_loading');
    await page.frameLocator('iframe').getByRole('button').waitFor({timeout:3000});
    assert.equal((await session.login(frame)).state,'login');
    assert.ok((await session.login(frame)).image);
    assert.deepEqual(counts(),[1,2]);
    assert.equal(page.isClosed(),false);
    assert.equal(await page.locator('[data-chat-answers-wrap]').innerText(),'虚构正文');
  });
}

test('千问未知验证域名、错误协议和非验证业务页面不加载、不返回坏页图像、不放行输入', async t => {
  const context = await browser.newContext({offline:true});
  t.after(() => context.close());
  const {page,counts} = await prepare(context,'https://sec.qianwen.com.invalid/verify');
  const session = new BrowserSession('qwen',context,5000,true);
  for (const address of ['https://sec.qianwen.com.invalid/verify','https://chat2-api.qianwen.com/chat',
      'http://sec.qianwen.com/verify','https://sec.qianwen.com:8443/verify','https://fake@sec.qianwen.com/verify']) {
    await page.locator('iframe').evaluate((el,url) => { (el as HTMLIFrameElement).src = url; },address);
    await page.waitForTimeout(100);
    const r = await session.login({action:'click',profile,x:200,y:115});
    assert.equal(r.state,'login');
    assert.equal(r.image,undefined);
    assert.ok(['verification_blocked','verification_unavailable'].includes(r.error ?? ''),r.error);
    await session.login({action:'refresh',profile});
  }
  assert.deepEqual(counts(),[1,0]);
  assert.equal(await session.ready(),false);
});
