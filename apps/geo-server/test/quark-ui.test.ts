import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { chromium } from 'playwright';

async function fixture(t: TestContext, view: string, windows=false, windowsQuark=false) {
  const browser = await chromium.launch({headless:process.env.TEST_HEADED !== '1'});
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true,viewport:{width:390,height:844}});
  page.setDefaultTimeout(9000);
  const mock = {state:'ready', reason:'', held:false, paused:false, expired:false};
  const actions: string[] = [], errors: string[] = [];
  const deadline = new Date(Date.now() + 600_000).toISOString();
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const send = (json:unknown) => route.fulfill({json});
    if (path.startsWith('/images/')) return route.fulfill({path:'frontend'+path});
    if (!path.startsWith('/ops/') && path !== '/novnc.js') {
      return route.fulfill({path:'frontend/ops'+(path==='/' ? '/index.html' : path)});
    }
    if (path === '/ops/session') return send({authenticated:!mock.expired});
    if (path === '/ops/tasks') return send({items:[],total:0});
    if (path === '/ops/usage') return send({items:[],customers:[]});
    if (path === '/ops/config') return send({deepseek:{configured:false}});
    if (path === '/ops/alerts') return send({items:mock.paused ? [
      {platform:'qwen',stage:'after_send',questionIndex:1,reason:'qwen_verification',deadline},
    ]:[]});
    const status = () => send({state:mock.state,transport:windows?'native':'quark',device:windowsQuark?'windows':undefined,reason:mock.reason || null,held:mock.held});
    if (path.startsWith('/ops/login/') && request.method() === 'GET') {
      if(windows && path==='/ops/login/wenxin') return send({state:'offline',transport:'native',reason:'offline',held:false});
      return path === (windows ? '/ops/login/kimi' : '/ops/login/qwen') ? status() : send({state:'ready'});
    }
    if (path === (windows ? '/ops/native/kimi' : '/ops/quark') && request.method() === 'POST') {
      if (mock.expired) return route.fulfill({status:401,json:{}});
      const {action} = request.postDataJSON();
      actions.push(action);
      if (action === 'open') Object.assign(mock,{held:true,reason:'manual',state:'login'});
      if (action === 'close' && mock.reason !== 'verification') {
        Object.assign(mock,{held:false,paused:false,reason:'',state:'ready'});
      }
      return status();
    }
    errors.push(request.method()+' '+path);
    return route.abort();
  });
  await page.goto('https://test.invalid/#'+view);
  return {page, mock, actions, errors};
}

test('夸克状态与 Mac 指引随连接更新，关闭、刷新和登录过期都不交还控制权', {timeout:30000}, async t => {
  const {page,mock,actions,errors} = await fixture(t,'platforms');
  const manage = page.getByRole('button',{name:'千问 · 接管夸克'});
  await manage.waitFor();
  assert.equal(await page.getByRole('button',{name:'千问 · 断开账号'}).count(),0);
  assert.equal(await page.getByRole('button',{name:'豆包 · 接管浏览器'}).count(),1);
  assert.equal(await page.getByRole('button',{name:'腾讯元宝 · 接管浏览器'}).count(),1);
  await manage.click();
  await page.locator('#quark-action').filter({hasText:'交还夸克'}).waitFor();
  assert.equal(await page.locator('#web-login').isVisible(),false);
  await page.locator('#close').click();
  await page.reload();
  await page.getByRole('button',{name:'千问 · 查看接管'}).click();
  await page.locator('#quark-action').filter({hasText:'交还夸克'}).waitFor();
  assert.deepEqual(actions,['open']);
  await page.locator('#quark-action').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  assert.deepEqual(actions,['open','close']);
  Object.assign(mock,{state:'offline',reason:'offline'});
  await page.getByRole('link',{name:'检测测试'}).click();
  await page.locator('#quark-summary').filter({hasText:'node quark/start.mjs'}).waitFor();
  const choice = page.locator('#choices').getByRole('button',{name:'千问'});
  assert.ok(await choice.isDisabled());
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  Object.assign(mock,{state:'ready',reason:''});
  await page.locator('#quark-summary').filter({hasText:'已连接'}).waitFor();
  assert.ok(await choice.isEnabled());
  await page.locator('#quark-manage').click();
  await page.locator('#quark-action').filter({hasText:'交还夸克'}).waitFor();
  mock.expired=true;
  await page.locator('#quark-action').click();
  await page.locator('#entry').waitFor();
  assert.deepEqual(actions,['open','close','open']);
  assert.ok(mock.held);
  assert.deepEqual(errors,[]);
});

test('直接进入任务页处理千问验证，未完成时显示提示，确认交还才恢复', {timeout:26000}, async t => {
  const {page,mock,actions,errors} = await fixture(t,'tasks');
  Object.assign(mock,{state:'login',reason:'verification',held:true,paused:true});
  await page.reload();
  await page.locator('#alerts').getByText('千问 · 第 2 题',{exact:false}).waitFor();
  await page.locator('#alerts button').click();
  await page.locator('#quark-status').filter({hasText:'图形验证'}).waitFor();
  assert.match(await page.locator('#quark-time').innerText(),/剩余/);
  assert.match(await page.locator('#quark-guide').innerText(),/请勿切换对话或重发问题/);
  assert.deepEqual(actions,[]);
  await page.locator('#quark-action').click();
  await page.locator('#dialog-error').filter({hasText:'尚未就绪'}).waitFor();
  mock.reason='manual';
  await page.locator('#quark-action:enabled').click();
  await page.locator('#alerts').waitFor({state:'hidden'});
  assert.deepEqual(actions,['close','close']);
  assert.deepEqual(errors,[]);
});

test('Windows 采集机显示专用窗口提示，不打开 noVNC，离线平台禁止试问',async t=>{
  const {page,actions,errors}=await fixture(t,'platforms',true);
  await page.getByRole('button',{name:'Kimi · 接管Chrome'}).click();
  await page.locator('#quark-action').filter({hasText:'交还Chrome'}).waitFor();
  assert.match(await page.locator('#quark-status').innerText(),/Windows 采集机/);
  assert.equal(await page.locator('#web-login').isVisible(),false);
  await page.locator('#quark-action').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'百度文心 · 连接说明'}).click();
  assert.equal(await page.locator('#quark-action').isVisible(),false);
  await page.locator('#close').click();
  await page.getByRole('link',{name:'检测测试'}).click();
  assert.equal(await page.locator('#choices button').count(),6);
  assert.ok(await page.locator('#choices').getByRole('button',{name:'百度文心'}).isDisabled());
  assert.ok(await page.locator('#choices').getByRole('button',{name:'Kimi'}).isEnabled());
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
  assert.deepEqual(actions,['open','close']);
  assert.deepEqual(errors,[]);
});

test('Windows 本机夸克使用采集机原窗口指引，保留千问接管接口',async t=>{
  const {page,mock,actions,errors}=await fixture(t,'platforms',false,true);
  await page.getByRole('button',{name:'千问 · 接管夸克'}).click();
  await page.locator('#quark-action').filter({hasText:'交还夸克'}).waitFor();
  assert.match(await page.locator('#quark-status').innerText(),/Windows 采集机/);
  assert.deepEqual(actions,['open']);
  await page.locator('#close').click();
  Object.assign(mock,{state:'offline',reason:'offline'});
  await page.getByRole('link',{name:'检测测试'}).click();
  await page.locator('#quark-summary').filter({hasText:'Windows 采集机'}).waitFor();
  assert.deepEqual(errors,[]);
});
