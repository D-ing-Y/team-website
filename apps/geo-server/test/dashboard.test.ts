import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type AddressInfo } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { createApi } from '../backend/api.js';
import type { workerClient } from '../backend/worker-client.js';
import { Vault } from '../backend/vault.js';
import { failure } from '../../../packages/contracts/types.js';

test('测试台用豆包网页登录、单独配置 DeepSeek，恢复测试结果并分别断开连接', {timeout:45000}, async t => {
  const tmp = await mkdtemp(join(tmpdir(),'geoqa-site-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const secret = randomBytes(32).toString('hex');
  const socket = createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port = (socket.address() as AddressInfo).port;
  socket.close();
  const origin = 'http://127.0.0.1:' + port;
  const signedIn = new Set<string>();
  const seen = new Set<string>();
  const commands: string[] = [];
  let allowLogin = false;
  const workers: ReturnType<typeof workerClient> = {
    async openLive() { return { state:'offline' }; },
    async closeLive() { return { state:'idle' }; },
    async status(platform, _signal, profile) {
      seen.add(platform);
      return {state: profile && signedIn.has(profile + platform) ? 'ready' : 'idle'};
    },
    async login(platform, profile, command) {
      commands.push(platform + '/' + command.action);
      const account = profile + platform;
      if (command.action === 'frame' && allowLogin) signedIn.add(account);
      if (command.action === 'disconnect') signedIn.delete(account);
      return {state: signedIn.has(account) ? 'ready' : command.action === 'disconnect' ? 'idle' : 'login'};
    },
    ready: async (platform, _signal, profile) => !!profile && signedIn.has(profile + platform),
    ask: async () => failure('unexpected_web_call'),
  };
  const questions: string[] = [];
  const service = await createApi('mock-token', {
    ask:async()=>failure('unexpected'),ready:async()=>false,timeoutMs:1000,
  }, {
    origin,secret,vault:new Vault(tmp,secret),workers,
    fetchImpl:async (url,init)=>{
      assert.match(String(url),/deepseek/);
      questions.push(JSON.parse(String(init?.body)).messages[0].content);
      return Response.json({stop_reason:'end_turn', content:[
        {type:'web_search_tool_result',content:[{type:'web_search_result',url:'https://example.org/',title:'参考'}]},
        {type:'text',text:'本地回答 <script>bad()</script>'},
      ]});
    },
  });
  await service.listen(port,'127.0.0.1');
  t.after(()=>service.close());
  const browser=await chromium.launch({headless:process.env.TEST_HEADED!=='1'});
  t.after(()=>browser.close());
  const a=await browser.newPage();
  const errors:string[]=[];
  a.on('pageerror',err=>errors.push(err.name));
  a.setDefaultTimeout(9000);
  await a.goto(origin);
  await a.locator('.doubao').getByText('未登录',{exact:true}).waitFor();
  assert.deepEqual([...seen].sort(),['doubao','qwen','yuanbao']);
  assert.deepEqual(await a.locator('#providers small').allTextContents(),['网页账号','网页账号','网页账号','官方 API']);
  assert.equal(await a.locator('.doubao h3').textContent(),'豆包');
  await a.click('#help');
  assert.match(await a.innerText('#guide'),/豆包、腾讯元宝和千问使用网页账号/);
  assert.doesNotMatch(await a.innerText('#guide'),/火山方舟|豆包助手/);
  await a.click('#close');
  await a.getByRole('button',{name:'豆包 · 登录账号'}).click();
  await a.getByText('等待你在官方窗口中完成登录',{exact:true}).waitFor();
  assert.equal(await a.innerText('#modal-title'),'登录豆包');
  assert.equal(await a.isVisible('#web-login'),true);
  assert.equal(await a.isVisible('#key-form'),false);
  assert.equal(commands[0],'doubao/start');
  allowLogin=true;
  await a.click('#done');
  await a.locator('.doubao .ok').waitFor();
  assert.ok(commands.includes('doubao/frame'));
  await a.getByRole('button',{name:'DeepSeek · 配置 API'}).click();
  assert.equal(await a.innerText('#modal-title'),'DeepSeek API 配置');
  assert.equal(await a.isVisible('#web-login'),false);
  assert.equal(await a.inputValue('#api-key'),'');
  const mockKey = randomBytes(20).toString('hex');
  await a.fill('#api-key',mockKey);
  await a.click('#save');
  await a.locator('.deepseek .ok').waitFor();
  assert.equal(await a.locator('#count').textContent(),'2 / 4');
  assert.equal(await a.evaluate(key=>JSON.stringify(localStorage).includes(key),mockKey),false);
  const b=await browser.newPage({viewport:{width:390,height:840}});
  await b.goto(origin);
  await b.locator('.doubao').getByText('未登录',{exact:true}).waitFor();
  assert.equal(await b.locator('#count').textContent(),'0 / 4');
  assert.equal(await b.evaluate(()=>document.body.scrollWidth<=window.innerWidth),true);
  await a.locator('#choices').getByRole('button',{name:'豆包',exact:true}).click();
  await a.fill('#prompt','测试题一\n测试题二');
  await a.click('#run');
  await a.getByText('2 / 2 完成 · 2 条联网已验证').waitFor();
  assert.deepEqual(questions,['测试题一','测试题二']);
  assert.equal(await a.locator('#results a').count(),2);
  assert.equal(await a.locator('#results script').count(),0);
  await a.reload();
  await a.getByText('2 / 2 完成 · 2 条联网已验证').waitFor();
  assert.equal(questions.length,2);
  await a.getByRole('button',{name:'DeepSeek · 更换 API'}).click();
  assert.equal(await a.inputValue('#api-key'),'');
  await a.click('#remove');
  await a.click('#yes');
  await a.getByText('1 / 4',{exact:true}).waitFor();
  await a.getByRole('button',{name:'豆包 · 断开账号'}).click();
  assert.equal(await a.innerText('#modal-title'),'断开豆包账号');
  await a.click('#yes');
  await a.getByText('0 / 4',{exact:true}).waitFor();
  assert.ok(commands.includes('doubao/disconnect'));
  assert.equal(signedIn.size,0);
  assert.deepEqual(errors,[]);
});
