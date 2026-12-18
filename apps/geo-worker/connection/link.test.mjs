import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { runLink } from './link.mjs';

const hex = () => randomBytes(32).toString('hex');
const settings = {token:hex(), workerKey:hex(), platforms:['yuanbao']};
const profile = hex();
const send = (socket, data) => socket.send(JSON.stringify(data));
const message = async socket => JSON.parse((await once(socket,'message'))[0]);
const task = (op, extra={}) => ({id:randomUUID(),platform:'yuanbao',profile,op,...extra});

test('只接受本机回环或指定 WSS 路径，拒绝共享凭证和未允许的平台', async () => {
  const options = {...settings,url:'ws://127.0.0.1:3456/device/v1',signal:AbortSignal.abort()};
  await runLink(options);
  await runLink({...options,url:'wss://cloud.example/device/v1'});
  for (const url of ['ws://cloud.example/device/v1','ws://localhost:3456/device/v1',
    'ws://127.0.0.1:70000/device/v1','wss://cloud.example/device/v1?token=x',
    'wss://user@cloud.example/device/v1','wss://cloud.example/../device/v1','wss://cloud.example/exchange'])
    await assert.rejects(runLink({...options,url}));
  for (const invalid of [{token:settings.workerKey},{workerKey:''},{platforms:['other']},{platforms:[]},
    {platforms:['yuanbao','yuanbao']}]) await assert.rejects(runLink({...options,...invalid}));
});

test('同一连接并行领取，断开后仅重新登记，不重问或跨连接回传', {timeout:10_000}, async t => {
  const calls = [];
  let identity='yuanbao', redirect=false;
  const worker=createServer(async (req,res)=>{
    let raw='';
    for await(const chunk of req) raw+=chunk;
    calls.push({method:req.method,url:req.url,body:raw && JSON.parse(raw),
      localKey:req.headers.authorization==='Bearer '+settings.workerKey});
    if (redirect) return res.writeHead(302,{location:'/exchange'}).end();
    if (req.url==='/ask') {
      await delay(200);
      res.end(JSON.stringify({answer:'虚构的示例',answer_status:'completed'}));
    } else res.end(JSON.stringify({platform:identity,transport:'native',ready:true}));
  });
  worker.listen(3103,'127.0.0.1');
  await once(worker,'listening');
  t.after(()=>{ worker.closeAllConnections(); worker.close(); });
  const server=new WebSocketServer({host:'127.0.0.1',port:0,path:'/device/v1'});
  await once(server,'listening');
  const control=new AbortController();
  const url='ws://127.0.0.1:'+server.address().port+'/device/v1';
  const connection=once(server,'connection');
  const running=runLink({...settings,url,signal:control.signal});
  t.after(async()=>{ control.abort(); await running; server.close(); });
  const [socket,handshake]=await connection;
  assert.equal(handshake.headers.authorization,'Bearer '+settings.token);
  const pull={type:'pull',platforms:settings.platforms};
  assert.deepEqual(await message(socket),pull);
  const pong=once(socket,'pong');
  socket.ping();
  await pong;
  async function rejected(input) {
    send(socket,input);
    assert.deepEqual(await message(socket),{id:input.id,platform:input.platform,ok:false});
  }
  const text={question:'幼儿园虚构测试',continuation:{key:'example:1',resume:false}};
  for (const invalid of [task('exchange'),task('ready',{url:'/exchange'}),task('ready',{platform:'doubao'}),
    task('ask',{...text,continuation:{...text.continuation,extra:true}}),task('ask',{profile:'x',...text}),
    task('takeover',{action:'disconnect'})]) await rejected(invalid);
  assert.equal(calls.length,0);
  const first=task('ask',text), second=task('ready');
  send(socket,first);
  send(socket,second);
  const ready=await message(socket);
  assert.equal(ready.id,second.id);
  assert.equal(ready.ok,true);
  assert.deepEqual(await message(socket),{id:first.id,platform:'yuanbao',ok:true,
    data:{answer:'虚构的示例',answer_status:'completed'}});
  assert.deepEqual(calls.find(c=>c.method==='POST').body,{platform:'yuanbao',profile,...text});
  assert.ok(calls.some(c=>c.url==='/ready?profile='+profile));
  identity='doubao';
  await rejected(task('takeover',{action:'open'}));
  assert.ok(!calls.some(c=>c.url==='/takeover'));
  identity='yuanbao';
  await rejected(task('takeover',{action:'open'}));
  assert.ok(!calls.some(c=>c.url==='/takeover'));
  redirect=true;
  await rejected(task('ready'));
  assert.ok(!calls.some(c=>c.url==='/exchange'));
  redirect=false;
  const next=once(server,'connection');
  const received=once(worker,'request');
  send(socket,task('ask',{...text,continuation:{key:'example:2',resume:false}}));
  await received;
  socket.terminate();
  const [fresh]=await next;
  assert.deepEqual(await message(fresh),pull);
  send(fresh,task('ready'));
  assert.equal((await message(fresh)).data.platform,'yuanbao');
  assert.equal(calls.filter(c=>c.url==='/ask').length,2);
  assert.ok(calls.every(c=>c.localKey));
});

test('握手不跟随重定向', {timeout:5000}, async t=>{
  const urls=[];
  const server=createServer((req,res)=>{
    urls.push(req.url);
    res.writeHead(302,{location:'/redirect'}).end();
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const control=new AbortController();
  const running=runLink({...settings,signal:control.signal,url:'ws://127.0.0.1:'+server.address().port+'/device/v1'});
  await once(server,'request');
  await delay(100);
  control.abort();
  await running;
  assert.deepEqual(urls,['/device/v1']);
});

test('CLI 拒绝软链配置，失败时不打印凭证', t=>{
  const root=mkdtempSync(join(tmpdir(),'geo-link-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'data');
  mkdirSync(dir);
  writeFileSync(join(dir,'worker.key'),settings.workerKey);
  const config=join(root,'redirected.json');
  writeFileSync(config,JSON.stringify({url:'ws://127.0.0.1:54321/device/v1',platforms:['qwen'],token:settings.token}));
  try { symlinkSync(config,join(dir,'device.json')); }
  catch (e) {
    if (process.platform==='win32' && e.code==='EPERM') return t.skip('此 Windows 账户不能创建测试软链');
    throw e;
  }
  const file=fileURLToPath(new URL('./link.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[file],{
    env:{...process.env,GEO_WINDOWS_ROOT:root},timeout:3000,encoding:'utf8',
  });
  assert.equal(result.status,1);
  assert.match(result.stderr,/GEO_WINDOWS_ROOT/);
  for (const secret of [settings.workerKey,settings.token])
    assert.ok(!(result.stdout+result.stderr).includes(secret));
});

test('设备状态区分未登记与已有设备在线，不显示凭证或服务器响应正文', {timeout:10000}, async t=>{
  const server=createServer();
  let status=403;
  server.on('upgrade',(_, socket)=>{
    socket.end('HTTP/1.1 '+status+' Rejected\r\nConnection: close\r\nContent-Length: 6\r\n\r\nsecret');
    status=409;
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const states=[];
  const control=new AbortController();
  await runLink({...settings,signal:AbortSignal.any([control.signal,AbortSignal.timeout(6000)]),
    url:'ws://127.0.0.1:'+server.address().port+'/device/v1',
    onState(value){states.push(value);if(states.length===2)control.abort()}});
  assert.deepEqual(states,['unauthorized','busy']);
});

test('桌面端显示队列和回传状态，不记录题文，暂停不接新任务', {timeout:6000},async t=>{
  let count=0,allow=true;
  const worker=createServer((req,res)=>{
    count++;
    req.resume();res.end(JSON.stringify({answer_status:'completed',search_status:'verified',answer:'虚构的展馆'}));
  });
  worker.listen(3103,'127.0.0.1');await once(worker,'listening');
  const server=new WebSocketServer({host:'127.0.0.1',port:0,path:'/device/v1'});
  await once(server,'listening');
  const events=[],controller=new AbortController(),connection=once(server,'connection');
  const running=runLink({...settings,url:'ws://127.0.0.1:'+server.address().port+'/device/v1',
    intervalMs:300,onTask:e=>events.push(e),accepting:()=>allow,signal:controller.signal});
  t.after(async()=>{controller.abort();await running;server.close();worker.closeAllConnections();worker.close();});
  const [ws]=await connection;await message(ws);
  for(const i of [1,2,3]){
    allow=i!==3;
    send(ws,task('ask',{question:'虚构问题',continuation:{key:'test:'+i,resume:false}}));
    assert.equal((await message(ws)).ok,allow);
  }
  assert.equal(count,2);
  assert.deepEqual(events.map(e=>e.phase),['running','verified','waiting','running','verified']);
  for (const e of events) assert.deepEqual(Object.keys(e).sort(),['id','phase','platform']);
});
