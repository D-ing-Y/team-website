// Launched only by check-geo.sh on a fresh, isolated database. Neither display accesses the internet.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import { serveDisplay } from '../backend/display.js';
import { fixture } from './managed-fixture.js';

assert.match(process.env.PGDATABASE || '',/^geo_test_[a-z0-9_]+$/);
const server=createServer();
const token=randomUUID();
let lease:object|undefined;
serveDisplay(server,token,{liveIdentity:()=>lease,endLive:()=>{lease=undefined;}});
await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok));
process.env.WORKER_TOKEN=token;
process.env.QWEN_WORKER_URL='http://127.0.0.1:'+(server.address() as AddressInfo).port;
let released=false, sent=0, reads=0;
const app=await fixture({
  openLive:async()=>{lease={};return {state:'login'};},
  closeLive:async()=>{lease=undefined;released=true;return {state:'idle'};},
  ready:async()=>released,
  ask:async (_p,_q,_signal,_profile,continuation)=>{
    if (!continuation?.resume) {
      sent++;
      return {answer_status:'needs_login',answer:'',search_status:'unverified',error:'login_after_send',
        sources:[],search_evidence:null};
    }
    reads++;
    return {answer_status:'completed',answer:'虚构答案',search_status:'verified',error:null,sources:[],
      search_evidence:'search_completed'};
  },
});
const origin='http://127.0.0.1:3001';
const headers={authorization:'Bearer '+process.env.GEO_API_KEY,'content-type':'application/json'};
const requestId=randomUUID();
async function submit() {
  const res=await fetch(origin+'/v2/runs',{method:'POST',headers,
    body:JSON.stringify({requestId,platforms:['qwen'],questions:['虚构测试题']})});
  assert.equal(res.status,202);
}
async function read() {
  return (await fetch(origin+'/v2/runs/'+requestId,{headers})).json();
}
await app.listen(3001,'127.0.0.1');
const desktop=await chromium.launch({headless:false,args:['--window-size=1440,1000','--window-position=0,0','--kiosk']});
const admin=await chromium.launch({headless:false,env:{...process.env,DISPLAY:':98'}});
try {
  const demo=await desktop.newPage({viewport:null});
  await demo.setContent('<body style="background:navy"><p>Drag test</p></body>');
  await demo.evaluate(()=>{
    document.addEventListener('mousemove',e=>{ if (e.buttons) document.body.dataset.x=String(e.clientX); });
    document.addEventListener('mouseup',()=>{ document.body.dataset.up='1'; });
  });
  const page=await admin.newPage({viewport:{width:1024,height:720}});
  page.setDefaultTimeout(12000);
  await page.goto(origin);
  assert.equal(await page.inputValue('#username'),'admin');
  await page.fill('#password',process.env.GEO_ADMIN_PASSWORD!);
  await page.click('#enter');
  await page.locator('#indicators .metric').first().waitFor();
  const total=async()=>((await (await page.request.get(origin+'/ops/usage')).json()).items as {valid:number}[])
    .reduce((n,i)=>n+i.valid,0);
  const start=await total();
  await submit();
  await page.getByRole('button',{name:'接管千问',exact:true}).click();
  await page.locator('#done:enabled').waitFor();
  const canvas=await page.locator('#desktop canvas').boundingBox();
  assert.ok(canvas && canvas.width>320);
  const at=(x:number)=>page.mouse.move(canvas.x+canvas.width*x,canvas.y+canvas.height*0.5,{steps:10});
  await at(0.3);
  await page.mouse.down();
  await at(0.65);
  await demo.waitForFunction(()=>Number(document.body.dataset.x)>820,null,{timeout:4000});
  assert.equal(await demo.getAttribute('body','data-up'),null);
  await page.mouse.up();
  await demo.waitForFunction(()=>document.body.dataset.up==='1',null,{timeout:4000});
  await submit();
  assert.equal((await read()).finished,0);
  assert.equal(await total(),start);
  await page.click('#done');
  for (let i=0;i<80 && !(await read()).finished;i++) await delay(100);
  await submit();
  assert.equal((await read()).results[0].answer,'虚构答案');
  assert.equal(await total(),start+1);
  assert.deepEqual({sent,reads},{sent:1,reads:1});
  console.log('维护站真实 noVNC 窗口、连续鼠标移动、监控告警、交还后原题续取、多次提交仅计一次均通过');
} finally {
  await Promise.all([admin.close(),desktop.close()]);
  await app.close();
  server.close();
}
