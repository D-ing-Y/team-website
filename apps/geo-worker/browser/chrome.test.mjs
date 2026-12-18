import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { windowsChrome } from '../quark/windows.mjs';
import { debugAddress, selectTab } from './chrome.mjs';
import { NativeSession, ports } from '../dist/apps/geo-worker/platforms/session.js';
import { createNative } from '../dist/apps/geo-worker/platforms/server.js';

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(),'geo-native-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('Chrome 独立资料与回环地址，拒绝重定向和多标签误选', t => {
  const env = {LOCALAPPDATA:'C:/Users/Example/AppData/Local', GEO_WINDOWS_ROOT:'F:/GEO',
    ProgramFiles:'C:/Program Files', WORKER_TOKEN:'example', GEO_NATIVE_KEY_FILE:'example'};
  for (const platform of Object.keys(ports)) {
    const desktop = windowsChrome(env,platform,file => file === env.GEO_WINDOWS_ROOT ||
      file.replaceAll('\\','/') === 'C:/Program Files/Google/Chrome/Application/chrome.exe');
    assert.equal(desktop.profile,'F:\\GEO\\data\\Chrome-'+platform);
    assert.equal(desktop.browserEnv.WORKER_TOKEN,undefined);
    assert.equal(desktop.browserEnv.GEO_NATIVE_KEY_FILE,undefined);
  }
  assert.throws(() => windowsChrome(env,'../Personal',() => true));
  const dir = temp(t), file = join(dir,'DevToolsActivePort'), path = '/devtools/browser/'+randomUUID();
  for (const value of ['65536\n'+path, '9222\n//other', '80\n'+path,'9222\n'+path+'?x']) {
    writeFileSync(file,value);
    assert.equal(debugAddress(dir),undefined);
  }
  writeFileSync(file,'4242\r\n'+path);
  assert.equal(debugAddress(dir),'ws://127.0.0.1:4242'+path);
  const origin = 'https://example.org', tab = (address=origin) => ({isClosed:()=>false,url:()=>address});
  const a = tab(), b = tab(), other = tab(origin+'.example.net');
  assert.equal(selectTab([other,a],origin),a);
  assert.equal(selectTab([a,b],origin),undefined);
  assert.equal(selectTab([b,a],origin,a),a);
  assert.equal(selectTab([b],origin,a),undefined);
});

const input = {platform:'kimi',profile:'a'.repeat(64),question:'虚构的星河园如何设置阅读角？',
  continuation:{key:'fiction:1',resume:false}};
function setup(t, ask) {
  const dir = temp(t), url = 'https://www.kimi.com/';
  const page = {url:()=>url,isClosed:()=>false,locator:()=>({filter:()=>({evaluateAll:async()=>false})})};
  const adapter = {url,state:async()=>'ready',ask};
  const restart = () => new NativeSession('kimi',adapter,async()=>page,dir);
  return {page,adapter,restart};
}

test('发送后中断，重启只读原会话并按实际模型恢复，结果回放零发送', async t => {
  let sends=0, reads=0;
  const expected = { answer_status:'completed',search_status:'unverified',search_evidence:null,
    sources:[],answer:'虚构答复',error:'search_not_observed' };
  const {page,restart}=setup(t,async ctx=>{
    if (!ctx.resume) {
      ctx.model='快速';
      ctx.mode='进阶';
      ctx.beforeSend();
      sends++;
      page.url=()=> 'https://www.kimi.com/chat/fake';
      ctx.bind(page.url(),'fake#1');
      throw Error('connection lost');
    }
    assert.equal(ctx.mode,'进阶');
    assert.equal(ctx.model,'快速');
    reads++;
    ctx.saveAnswer(expected.answer);
    return expected;
  });
  const first=restart();
  assert.equal((await first.ask({...input,continuation:{...input.continuation,resume:true}},3000)).error,'native_unbound');
  assert.equal((await first.ask(input,3000)).error,'native_interrupted');
  const restored=restart(), original=page.url;
  page.url=()=> 'https://www.kimi.com/chat/different';
  assert.equal((await restored.ask(input,3000)).error,'native_mismatch');
  page.url=original;
  assert.deepEqual(await restored.ask(input,3000),expected);
  assert.deepEqual(await restart().ask(input,3000),expected);
  assert.equal((await restored.ask({...input,question:'另一题'},3000)).error,'native_conflict');
  assert.equal((await restored.ask({...input,mode:'标准'},3000)).error,'native_conflict');
  assert.deepEqual([sends,reads],[1,1]);
});

test('发送边界落盘后无绑定不得重发，未登录不能交还，端口错配不能发题', async t=>{
  let sends=0;
  const {adapter,restart}=setup(t, async ctx=>{
    ctx.beforeSend();
    sends++;
    throw Error('unknown');
  });
  const session=restart();
  await assert.rejects(createNative('bad',session));
  const token=randomBytes(32).toString('hex'), server=await createNative(token,session);
  await server.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  const base=await server.getUrl();
  const post=(path,data)=>fetch(base+path,{method:'POST',headers:{authorization:'Bearer '+token,
    'content-type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await fetch(base+'/ready')).status,401);
  assert.equal((await post('/ask',{...input,platform:'wenxin'})).status,400);
  assert.equal((await post('/ask',{...input,url:'https://example.org'})).status,400);
  const control=action=>post('/takeover',{profile:input.profile,action}).then(r=>r.json());
  assert.equal((await control('open')).held,true);
  adapter.state=async()=>'verification';
  assert.equal((await control('close')).ready,false);
  assert.equal((await (await post('/ask',input)).json()).answer_status,'needs_login');
  adapter.state=async()=>'ready';
  assert.equal((await control('close')).ready,true);
  assert.equal((await (await post('/ask',input)).json()).error,'native_interrupted');
  assert.equal((await restart().ask(input,4000)).error,'native_unbound');
  assert.equal(sends,1);
});
