import test from 'node:test';
import '../browser/chrome.test.mjs';
import '../connection/link.test.mjs';
import assert from 'node:assert/strict';
import { join, win32 } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { existsSync, linkSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { windowsQuark, workerKey, nativeWorker } from '../quark/windows.mjs';

test('Windows 夸克只使用专用目录，不将服务凭证传给浏览器',()=>{
  const env={LOCALAPPDATA:'C:\\Users\\示例\\AppData\\Local',ProgramFiles:'C:\\Program Files',
    WORKER_TOKEN:'private',VAULT_SECRET:'private',GEO_QUARK_PROFILE:'C:\\Daily',SystemRoot:'C:\\Windows'};
  const file='C:\\Program Files\\Quark\\Application\\quark.exe';
  const config=windowsQuark(env,p=>p===file);
  assert.equal(config.app,file);
  assert.equal(config.profile,env.LOCALAPPDATA+'\\GEO\\Quark');
  assert.equal(config.browserEnv.SystemRoot,env.SystemRoot);
  assert.equal(config.browserEnv.WORKER_TOKEN,undefined);
  assert.equal(config.browserEnv.VAULT_SECRET,undefined);
  assert.throws(()=>windowsQuark(env,()=>false));
  for (const path of ['\\\\server\\share\\quark.exe','d:\\other.exe','quark.exe'])
    assert.throws(()=>windowsQuark({...env,GEO_QUARK_EXE:path},()=>true));
  assert.equal(windowsQuark({...env,GEO_QUARK_EXE:'D:\\测试 1\\Quark.exe'},()=>true).app,'D:\\测试 1\\Quark.exe');
});

test('数据盘目录同时容纳专用档案和浏览器临时文件，拒绝网络路径和盘符根目录',()=>{
  const env={LOCALAPPDATA:'C:\\Users\\Example\\AppData\\Local',GEO_WINDOWS_ROOT:'F:\\GEO'};
  const desktop=windowsQuark(env,()=>true);
  assert.equal(desktop.profile,'F:\\GEO\\data\\Quark');
  assert.equal(desktop.browserEnv.TEMP,'F:\\GEO\\data\\Temp');
  assert.equal(desktop.browserEnv.TMP,desktop.browserEnv.TEMP);
  for (const value of ['F:\\','GEO','\\\\server\\share\\GEO','F:\\GEO\\..\\other'])
    assert.throws(()=>windowsQuark({...env,GEO_WINDOWS_ROOT:value},()=>true));
  assert.throws(()=>windowsQuark(env,file=>file!==env.GEO_WINDOWS_ROOT));
});

test('便携版直接启动沿用数据盘，并尊重单独配置的夸克路径',()=>{
  const exe='F:/Quark/quark.exe';
  const env={LOCALAPPDATA:'C:/Users/Example/AppData/Local',GEO_QUARK_EXE:exe};
  const installed=p=>[exe,'F:/GEO','F:/GEO/node-runtime/node.exe'].includes(p.replaceAll(win32.sep,'/'));
  const direct=windowsQuark(env,installed,'F:/GEO/worker/quark');
  assert.equal(direct.profile.replaceAll(win32.sep,'/'),'F:/GEO/data/Quark');
  assert.equal(direct.app,exe);
  const auto=windowsQuark({LOCALAPPDATA:env.LOCALAPPDATA},installed,'F:/GEO/worker/quark');
  assert.equal(auto.app.replaceAll(win32.sep,'/'),exe);
  assert.equal(auto.base,direct.base);
  const custom=windowsQuark({...env,GEO_WINDOWS_ROOT:'E:/Dedicated'},()=>true,'F:/GEO/worker/quark');
  assert.equal(custom.base.replaceAll(win32.sep,'/'),'E:/Dedicated/data');
});

test('先验证文件权限，再生成持久凭证；拒绝不安全、损坏或多重链接的文件',t=>{
  const dir=mkdtempSync(join(tmpdir(),'geo-credential-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'worker.key');
  const deny=()=>{throw Error('ACL');};
  assert.throws(()=>workerKey(file,deny),/ACL/);
  assert.ok(!existsSync(file));
  const key=workerKey(file,()=>assert.equal(statSync(file).size,0));
  assert.ok(/^[0-9a-f]{64}$/.test(key));
  assert.throws(()=>workerKey(file,deny),/ACL/);
  assert.ok(workerKey(file,()=>{})===key);
  writeFileSync(file,'x'.repeat(64));
  assert.throws(()=>workerKey(file,()=>{}),/格式错误/);
  linkSync(file,join(dir,'alias'));
  assert.throws(()=>workerKey(file,()=>{}),/worker.key/);
});

test('本机采集端拒绝弱凭证，原生回环接口收发虚构题目，重复请求只读',async t=>{
  await assert.rejects(nativeWorker(''));
  const token=randomUUID();
  const runtime=await nativeWorker(token,0);
  t.after(()=>runtime.close());
  const {base}=runtime;
  assert.equal(new URL(base).hostname,'127.0.0.1');
  const headers={authorization:'Bearer '+token,'content-type':'application/json'};
  assert.equal((await fetch(base+'/ready')).status,401);
  const client=randomUUID(), document='d';
  const send=event=>runtime.exchange({client,document,event});
  assert.throws(()=>send({kind:'poll',state:'wrong'}));
  const poll={kind:'poll',state:'ready',path:'/quarkchat'};
  assert.ok(send(poll).ok);
  assert.equal((await (await fetch(base+'/ready',{headers})).json()).ready,true);
  const key='fiction:qwen:0',question='虚构科技馆科普展板';
  const ask=()=>fetch(base+'/ask',{method:'POST',headers,signal:AbortSignal.timeout(5000),
    body:JSON.stringify({platform:'qwen',profile:'a'.repeat(64),question,continuation:{key,resume:false}})}).then(r=>r.json());
  const result=ask();
  let job;
  for (let i=0; i<80&&!job; i++) {
    await wait(10);
    job=send(poll).job;
  }
  assert.ok(job);
  assert.equal(job.question,question);
  assert.ok(send({kind:'boundary',key}).go);
  assert.equal(send({kind:'boundary',key}).ok,false);
  assert.ok(send({kind:'bound',key,turn:'abc',path:'/quarkchat/123'}).ok);
  assert.ok(send({kind:'result',key,turn:'abc',text:'虚构答复',total:1,ref:'sources',
    links:[{title:'虚构来源',url:'https://example.org/a'}]}).ok);
  const completed=await result;
  assert.equal(completed.answer,'虚构答复');
  assert.equal(completed.search_status,'verified');
  assert.deepEqual(await ask(),completed);
  assert.equal(send(poll).job,undefined);
});
