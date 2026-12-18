import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { WebSocket } from 'ws';
import { serveDisplay } from '../backend/display.js';
import { connectDisplay, Takeovers } from '../backend/takeover.js';

async function listen(server:Server) {
  await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok));
  return 'http://127.0.0.1:'+(server.address() as AddressInfo).port;
}

test('管理会话经单次授权实时操作隔离 X11 窗口，禁止越权和票据重放', {
  skip: process.env.TEST_LIVE_DESKTOP!=='1', timeout: 40_000,
},async t=>{
  const js=await readFile('dist/ops/novnc.js');
  const app=createServer((req,res)=>{
    if (req.url==='/novnc.js') {res.setHeader('content-type','text/javascript');res.end(js);return;}
    res.setHeader('content-type','text/html');
    res.end('<style>body{margin:0}#desk{height:100vh}</style><div id="desk"></div>');
  });
  const worker=createServer();
  const base=await listen(worker);
  const origin=await listen(app);
  const token='fixture-only', profile='a'.repeat(64);
  let live=true;
  serveDisplay(worker,token,{liveIdentity:p=>p===profile && live ? worker : undefined,endLive:()=>{live=false;}});
  const sessions=new Takeovers({origin,valid:req=>req.headers.cookie==='ops=test',
    open:async()=>({state:'ready'}),release:async()=>({state:'idle'}),
    connect:(_,signal)=>connectDisplay(base,token,profile,signal)});
  sessions.bind(app);
  t.after(async()=>{await sessions.onModuleDestroy();app.close();worker.close();});
  await assert.rejects(connectDisplay(base,'bad',profile,new AbortController().signal));
  const {path}=await sessions.open('qwen',{headers:{cookie:'ops=test'}} as any);
  const url=origin.replace('http:','ws:')+path;
  const reject=(cookie:string,site=origin)=>new Promise<number>((resolve,reject)=>{
    const ws=new WebSocket(url,{headers:{origin:site,cookie}});
    ws.on('open',()=>{ws.terminate();reject(Error('unexpected access'));});
    ws.on('error',reject);
    ws.on('unexpected-response',(_,res)=>{res.resume();resolve(res.statusCode!);});
  });
  assert.equal(await reject('other=test'),403);
  assert.equal(await reject('ops=test','https://invalid.example'),403);
  const remote=await chromium.launch({headless:false,args:['--window-size=1440,1000','--window-position=0,0','--kiosk']});
  t.after(()=>remote.close());
  const page=await remote.newPage({viewport:null});
  await page.setContent('<body style="background:navy"><button>Drag test</button><input type="range" aria-label="volume" value="0" style="position:absolute;left:200px;top:560px;width:800px;height:40px;margin:0"></body>');
  await page.evaluate(()=>{
    for (const name of ['mousedown','mousemove','mouseup']) document.addEventListener(name,e=>{
      const ev=e as MouseEvent;
      if (ev.buttons || name==='mouseup') document.body.dataset[name]=String(ev.clientX);
    });
  });
  const local=await chromium.launch({headless:false,env:{...process.env,DISPLAY:':98'}});
  t.after(()=>local.close());
  const client=await local.newPage({viewport:{width:720,height:500},deviceScaleFactor:2});
  await client.context().addCookies([{url:origin,name:'ops',value:'test',httpOnly:true}]);
  await client.goto(origin);
  await client.evaluate(async ({url,module})=>{
    const RFB=(await import(module)).default;
    const rfb=new RFB(document.querySelector('#desk'),url);
    rfb.scaleViewport=true;
    rfb.addEventListener('connect',()=>document.body.dataset.state='connected');
    rfb.addEventListener('disconnect',()=>document.body.dataset.state='disconnected');
  },{url,module:'/novnc.js'});
  await client.waitForFunction(()=>!!document.body.dataset.state,null,{timeout:7500});
  assert.equal(await client.getAttribute('body','data-state'),'connected');
  assert.equal(await reject('ops=test'),403);
  await client.mouse.move(125,220);
  await client.mouse.down();
  await client.mouse.move(430,220,{steps:15});
  await page.waitForFunction(()=>Number(document.body.dataset.mousemove)>750,null,{timeout:3500});
  assert.equal(await page.getAttribute('body','data-mouseup'),null);
  await client.mouse.up();
  await page.waitForFunction(()=>Number(document.body.dataset.mouseup)>750,null,{timeout:3500});
  // A local HTML volume control exercises the full horizontal travel and release
  // of the pointer at the far end, at both fitted and unscaled desktop sizes.
  for (const width of [720,1440]) {
    await client.setViewportSize({width,height:width===720?500:1000});
    await client.waitForFunction(w=>document.querySelector('canvas')?.getBoundingClientRect().width===w,width,{timeout:4000});
    await page.evaluate(()=>{
      document.querySelector('input')!.value='0';
      delete document.body.dataset.mouseup;
    });
    // X11 transmits the entire desktop including Chromium's toolbar.
    const y=await page.evaluate(()=>580+window.screenY+window.outerHeight-window.innerHeight);
    const k=width/1440;
    await client.mouse.move(208*k,y*k);
    await client.mouse.down();
    await client.mouse.move(600*k,y*k,{steps:10});
    await page.waitForFunction(()=>Number(document.querySelector('input')!.value)>40,null,{timeout:3500});
    assert.equal(await page.getAttribute('body','data-mouseup'),null);
    await client.mouse.move(998*k,y*k,{steps:10});
    await client.mouse.up();
    await page.waitForFunction(()=>Number(document.body.dataset.mouseup)>=990,null,{timeout:3500});
    assert.equal(await page.getByRole('slider',{name:'volume'}).inputValue(),'100');
  }
  await sessions.close('qwen',path);
  await client.waitForFunction(()=>document.body.dataset.state==='disconnected',null,{timeout:3500});
  assert.equal(sessions.active('qwen'),false);
});
