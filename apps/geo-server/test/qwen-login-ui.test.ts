import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { chromium } from 'playwright';

// Test the operations page offline with a synthetic desktop. No provider
// credentials, images, or navigation are needed to exercise lease lifetime.
const rfb = `export default class Client extends EventTarget {
  constructor(target, url) {
    super();
    if (!/^wss:\\/\\/test\\.invalid\\/ops\\/live\\/lease-\\d+$/.test(url)) throw new Error();
    target.append(document.createElement('canvas'));
    target.addEventListener('lost', () => this.disconnect(), {once:true});
    queueMicrotask(() => this.dispatchEvent(new Event('connect')));
  }
  disconnect() { this.dispatchEvent(new Event('disconnect')); }
}`;

async function fixture(t: TestContext, paused = true, viewport?: {width:number;height:number}) {
  const browser = await chromium.launch({headless:process.env.TEST_HEADED !== '1'});
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true,viewport});
  page.setDefaultTimeout(6400);
  const events: string[] = [];
  const errors: string[] = [];
  const mock = {
    state:'ready', paused, submissions:0,
    beforeGrant: () => Promise.resolve(),
  };
  let count = 0;
  const deadline = new Date(Date.now() + 600_000).toISOString();
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/novnc.js') return route.fulfill({ body:rfb, contentType:'text/javascript' });
    if (path.startsWith('/images/')) return route.fulfill({path:'frontend' + path});
    if (!path.startsWith('/ops/')) return route.fulfill({path:'frontend/ops' + (path === '/' ? '/index.html' : path)});
    if (path === '/ops/session') return route.fulfill({ json:{ authenticated:true } });
    if (path === '/ops/tasks') return route.fulfill({ json:{ items:[], total:0 } });
    if (path === '/ops/usage') return route.fulfill({ json:{ items:[], customers:[] } });
    if (path === '/ops/config') return route.fulfill({ json:{ deepseek:{configured:false} } });
    if (path === '/ops/alerts') return route.fulfill({ json:{ items:mock.paused ? [
      {platform:'qwen', stage:'after_send', questionIndex:0, reason:mock.submissions ? 'qwen_retry_required' : 'login_after_send', deadline},
      {platform:'doubao', stage:'before_send', questionIndex:1, reason:'needs_login', deadline},
    ] : [] } });
    if (path === '/ops/runs' && request.method() === 'POST') {
      mock.submissions++;
      mock.paused = true;
      return route.fulfill({ json:{run_id:'fixture-only', total:1} });
    }
    if (path === '/ops/runs/fixture-only') {
      return route.fulfill({ json:{
        run_id:'fixture-only', total:1, finished:mock.paused ? 0 : 1, status:mock.paused ? 'running' : 'completed',
        paused_platforms:mock.paused ? ['qwen'] : [],
        results:mock.paused ? [] : [{
          platform:'qwen', question_index:0, question:'虚构试问', answer:'虚构回复', answer_status:'completed',
          search_status:'verified', sources:[],
        }],
      } });
    }
    if (path.startsWith('/ops/login/') && request.method() === 'GET') {
      return route.fulfill({ json:{state:mock.state} });
    }
    if (path.startsWith('/ops/takeover/')) {
      const platform = path.split('/').pop();
      if (request.method() === 'POST') {
        const lease = '/ops/live/lease-' + ++count;
        events.push('open ' + platform + ' ' + lease);
        await mock.beforeGrant();
        return route.fulfill({ json:{path:lease,expiresAt:deadline} });
      }
      if (request.method() === 'DELETE') {
        if (mock.submissions) mock.paused = false;
        events.push('close ' + platform + ' ' + request.postDataJSON().path);
        return route.fulfill({ json:{} });
      }
    }
    errors.push(request.method() + ' ' + path);
    return route.abort();
  });
  await page.goto('https://test.invalid/#test');
  return {page, mock, events, errors};
}

test('验证期间跨页面显示提醒，短信后短暂就绪、再次验证和断线均保留人工处理入口', {timeout:24_000}, async t => {
  const {page,mock,events,errors} = await fixture(t);
  await page.locator('#alerts').getByText('千问 · 第 1 题',{exact:false}).waitFor();
  assert.match(await page.locator('#alerts').innerText(), /豆包 · 第 2 题 · 等待发送/);
  await page.getByRole('link',{name:'用量统计'}).click();
  await page.getByRole('button',{name:'接管千问',exact:true}).click();
  await page.locator('#desktop canvas').waitFor();
  assert.match(await page.locator('#window-time').innerText(), /剩余/);
  assert.match(await page.locator('#guide').innerText(), /不要切换会话/);
  const status = (hasText:string) => page.locator('#login-status').filter({hasText}).waitFor();
  await status('平台已就绪');
  mock.state = 'login';
  await status('图形验证');
  assert.equal(await page.locator('#desktop canvas').count(),1);
  assert.deepEqual(events,['open qwen /ops/live/lease-1']);
  await page.locator('#zoom').click();
  assert.equal(await page.locator('#zoom').innerText(),'适应窗口');
  await page.locator('#desktop').dispatchEvent('lost');
  await page.locator('#reconnect').click();
  await page.locator('#desktop canvas').waitFor();
  await page.getByRole('button',{name:'结束接管并继续检测'}).click();
  await page.locator('#modal').waitFor({state:'hidden'});
  assert.deepEqual(events, ['open qwen /ops/live/lease-1','close qwen /ops/live/lease-1',
    'open qwen /ops/live/lease-2','close qwen /ops/live/lease-2']);
  await page.getByRole('button',{name:'接管豆包',exact:true}).click();
  await page.locator('#desktop canvas').waitFor();
  assert.match(await page.locator('#guide').innerText(), /短信/);
  await page.locator('#close').click();
  mock.paused = false;
  await page.locator('#alerts').waitFor({state:'hidden'});
  assert.equal(events.at(-1), 'close doubao /ops/live/lease-3');
  assert.deepEqual(errors,[]);
});

test('平台管理可接管已登录的腾讯元宝，提前关闭时释放迟到的票据，不打开旧桌面', {timeout:14_000}, async t => {
  const {page,mock,events,errors} = await fixture(t, false, {width:390,height:844});
  await page.getByRole('link',{name:'平台管理'}).click();
  let grant!: () => void;
  const pending = new Promise<void>(resolve => { grant = resolve; });
  mock.beforeGrant = () => pending;
  const requested = page.waitForRequest('**/ops/takeover/yuanbao');
  await page.getByRole('button',{name:'腾讯元宝 · 接管浏览器'}).click();
  await requested;
  await page.locator('#close').click();
  const released = page.waitForResponse(r => r.url().endsWith('/ops/takeover/yuanbao') && r.request().method() === 'DELETE');
  grant();
  await released;
  assert.equal(await page.locator('#desktop canvas').count(),0);
  assert.deepEqual(events, ['open yuanbao /ops/live/lease-1','close yuanbao /ops/live/lease-1']);
  assert.deepEqual(errors,[]);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
});

test('任务页刷新后保留内部试问入口，人工交还后只轮询原任务，不再次提交', {timeout:20_000}, async t => {
  const {page,mock,events,errors} = await fixture(t, false);
  const qwen = page.getByRole('button',{name:'千问',exact:true});
  await qwen.click();
  const choice = await qwen.elementHandle();
  await page.locator('#refresh').click();
  await page.locator('#refresh:enabled').waitFor();
  assert.ok(await choice.evaluate(el => el.isConnected));
  assert.equal(await qwen.getAttribute('aria-pressed'),'true');
  await page.locator('#prompt').fill('虚构试问');
  await page.locator('#run').click();
  await page.locator('#pending').filter({hasText:'等待处理'}).waitFor();
  await page.getByRole('link',{name:'检测任务'}).click();
  await page.locator('#test-reference').waitFor();
  await page.reload();
  await page.locator('#test-position').filter({hasText:'0 / 1'}).waitFor();
  await page.locator('#alerts').getByText('千问回答中断，请接管查看原题。',{exact:false}).waitFor();
  await page.getByRole('button',{name:'接管千问',exact:true}).click();
  await page.getByRole('button',{name:'结束接管并继续检测'}).click();
  await page.locator('#test-position').filter({hasText:'1 / 1'}).waitFor();
  await page.getByRole('link',{name:'查看试问'}).click();
  await page.locator('#results').getByText('虚构回复').waitFor();
  await page.locator('#alerts').waitFor({state:'hidden'});
  assert.equal(mock.submissions,1);
  assert.deepEqual(events, ['open qwen /ops/live/lease-1','close qwen /ops/live/lease-1']);
  assert.deepEqual(errors,[]);
});
