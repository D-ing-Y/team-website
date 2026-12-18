import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Site } from '../backend/site.js';
import { Vault } from '../backend/vault.js';
import { retryBeforeSend } from '../../../packages/contracts/types.js';
import { workerClient, windowsQuark } from '../backend/worker-client.js';

test('Windows 采集器只接受受控回环，已接管或配置不完整时拒绝发题',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'geo-desktop-'));
  const file=join(dir,'worker.key');
  const token=randomBytes(32).toString('hex'), profile='a'.repeat(64), secret='b'.repeat(64);
  const previous=process.env;
  process.env={...previous,GEO_MANAGED:'true',GEO_NATIVE_KEY_FILE:file,DOUBAO_TRANSPORT:'native',YUANBAO_TRANSPORT:'native'};
  t.after(async()=>{process.env=previous;await rm(dir,{recursive:true,force:true});});
  const selected=['doubao','yuanbao','kimi','wenxin'] as const;
  const urls:Partial<Record<typeof selected[number],string>>={};
  const calls:string[]=[];
  const sent=new Set<string>();
  const errors:string[]=[];
  for(const platform of selected) {
    let held=false;
    const server=createServer(async(req,res)=>{
      if (req.headers.authorization!=='Bearer '+token) errors.push('凭证错误');
      let body='';
      for await(const part of req) body+=part;
      const input=body ? JSON.parse(body) : {};
      if (req.url==='/ask') {
        if(input.platform!==platform || input.profile!==profile || !input.continuation || input.question!=='同文原题') errors.push('请求不匹配');
        const {key,resume}=input.continuation;
        calls.push(platform);
        if (resume || sent.has(key)) errors.push('不应重问或重读');
        sent.add(key);
        res.end(JSON.stringify({answer_status:'completed',answer:'无来源的正文',search_status:'unverified',search_evidence:null,sources:[],error:null}));
        return;
      }
      if(req.url==='/takeover') held=input.action==='open';
      else if(req.url!=='/ready?profile='+profile) errors.push('意外接口');
      res.end(JSON.stringify({platform,transport:'native',state:held?'login':'ready',ready:!held,held,reason:held?'manual':null}));
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>{server.closeAllConnections();server.close();});
    urls[platform]='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  }
  const signal=AbortSignal.timeout(10000);
  process.env.QWEN_TRANSPORT='quark';
  assert.equal(windowsQuark('http://127.0.0.1:3101','win32'),true);
  assert.equal(windowsQuark('http://127.0.0.1:3101','darwin'),false);
  assert.equal(windowsQuark('http://qwen:3100','win32'),false);
  assert.equal(windowsQuark('http://192.0.2.3:3101','win32'),false);
  assert.equal(await workerClient(undefined,urls).ready('doubao',signal,profile),false);
  assert.equal(await workerClient('other',urls).ready('kimi',signal,profile),false);
  await writeFile(file,token,{mode:0o600});
  for(const kimi of ['http://192.0.2.3:3104','http://127.0.0.1:3104/path','http://127.0.0.1:3104@invalid','http://127.0.0.1:70000',urls.wenxin]){
    assert.equal(await workerClient('other',{kimi}).ready('kimi',signal,profile),false);
  }
  const swapped=workerClient('other',{kimi:urls.wenxin});
  assert.equal((await swapped.openLive('kimi',profile)).state,'offline');
  const workers=workerClient('other',urls);
  assert.equal(await workers.ready('wenxin',signal,profile),true);
  const site=new Site({origin:'http://127.0.0.1',secret,vault:new Vault(dir,secret),workers,recoveryMs:2000,pollMs:5},1000);
  t.after(()=>site.onModuleDestroy());
  const batch={questions:['同文原题','同文原题'],platforms:selected};
  assert.ok((await workers.openLive('kimi',profile)).held);
  await assert.rejects(site.submit(profile,batch),/刷新连接状态/);
  assert.equal(calls.length,0);
  assert.equal((await workers.closeLive('kimi',profile)).held,false);
  const {run_id}=await site.submit(profile,batch);
  for(let i=0;i<100 && site.lookup(profile)?.running;i++) await delay(10);
  const result=site.result(profile,run_id);
  assert.equal(result.finished,8);
  assert.equal(calls.length,8);
  assert.equal(sent.size,8);
  assert.ok(result.results.every(r=>r.channel==='consumer_web' && r.search_status==='unverified' && r.answer==='无来源的正文'));
  assert.deepEqual(errors,[]);
});

test('原生采集只允许明确未发送的异常恢复发送',()=>{
  for(const code of ['native_not_ready','native_capacity','native_draft','native_mode_unavailable']) assert.equal(retryBeforeSend(code),true);
  for(const code of ['native_interrupted','native_unbound','native_mismatch','native_conflict','unexpected']) assert.equal(retryBeforeSend(code),false);
});
