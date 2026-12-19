// Isolated acceptance only. The two loopback clients return synthetic observations.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { WebSocket } from 'ws';

const origin=process.env.SITE_ORIGIN || 'http://detector:3000';
assert(['http://127.0.0.1:3000','http://detector:3000'].includes(origin));
const {DEVICE,ADMIN,SERVICE,PGDATABASE}=process.env;
assert(PGDATABASE?.startsWith('geo_test_') && DEVICE && ADMIN && SERVICE);
let cookie='';
async function call(path,body,status=200,method=body?'POST':'GET',service=path.startsWith('/v2/')){
  const headers={origin,'content-type':'application/json',...(service?{authorization:'Bearer '+SERVICE}:{cookie})};
  const r=await fetch(origin+path,{method,headers,body:body&&JSON.stringify(body)});
  assert.equal(r.status,status,path+' HTTP '+r.status);
  if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
  return r.json();
}
const history=[];
const response={answer_status:'completed',answer:'虚构园的科普活动',search_status:'verified',
  search_evidence:'source_panel',sources:[{title:'示例',url:'https://example.org',site:'示例'}],error:null};
let disconnect=false;
async function connect(name,token){
  const socket=new WebSocket(origin.replace('http:', 'ws:')+'/device/v1',{headers:{Authorization:'Bearer '+token,'X-Geo-Version':'2.1.0'}});
  await once(socket,'open');
  socket.on('message',async frame=>{
    const {id,platform,op,continuation}=JSON.parse(frame);
    let data={platform,transport:'native',state:'ready',ready:true,held:false,reason:null};
    if(op==='ask'){
      history.push({name,resume:continuation.resume,platform});
      if(disconnect){disconnect=false;socket.terminate();return;}
      await wait(180);
      data=response;
    }else assert.equal(op,'ready');
    if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({id,platform,ok:true,data}));
  });
  socket.send(JSON.stringify({type:'pull',platforms:['doubao','yuanbao']}));
  socket.ping();await once(socket,'pong');
  return socket;
}
const devices=()=>call('/ops/devices');
const job={questions:['虚构园的科普活动有哪些？'],platforms:['doubao']};
async function complete(url){
  for(let i=0;i<90;i++){
    const run=await call(url);
    if(run.status==='completed'){
      assert.equal(run.results[0]?.answer_status,'completed');
      return run;
    }
    await wait(200);
  }
  throw Error('collection timeout');
}
for(let i=0;i<50;i++){
  if(await fetch(origin+'/health').then(r=>r.ok,()=>false))break;
  await wait(200);
}
await call('/ops/devices',null,401);
await call('/ops/devices',null,401,'GET',true);
await call('/ops/login',{username:'admin',password:ADMIN});
assert((await call('/ops/session')).fleet);
const token=createHash('sha256').update(DEVICE+'second').digest('hex');
const digest=createHash('sha256').update(token).digest('hex');
const [a]= (await devices()).items;
const b=(await devices()).items.find(i=>i.name==='GEO-WIN-02')??await call('/ops/devices',{name:'GEO-WIN-02',digest},201);
await call('/ops/devices',{name:'repeat',digest},409);
const policy=(node,changes={})=>call('/ops/devices/'+node.id,{name:node.name??'GEO-WIN-02',enabled:true,paused:false,capacity:1,priority:5,disabled:[],...changes},200,'PUT');
await policy(a);await policy(b);
let first=await connect('A',DEVICE);
const second=await connect('B',token);
try{
  const inv=await devices();
  assert(!JSON.stringify(inv).includes(digest));
  assert.equal(inv.items.filter(n=>n.online).length,2);
  await call('/ops/native/doubao',{action:'open'},404);
  await call('/ops/quark',{action:'open'},404);
  await call('/ops/takeover/doubao',{},404);
  await call('/v2/runs',{...job,deviceId:a.id,requestId:randomUUID()},400);
  await call('/ops/runs',{...job,deviceId:randomUUID()},409);
  const usage=async()=>(await call('/ops/usage')).items.reduce((n,v)=>n+v.valid,0);
  const before=await usage();
  const test=await call('/ops/runs',{...job,deviceId:b.id},202);
  await complete('/ops/runs/'+test.run_id);
  assert.equal(history[0].name,'B');
  assert.equal(await usage(),before);
  console.log('PASS two devices, registration, target B, no internal usage, tenant/admin isolation');
  const tasks=await Promise.all([0,1].map(()=>call('/v2/runs',{...job,requestId:randomUUID()},202)));
  for(const t of tasks)await complete('/v2/runs/'+t.run_id);
  assert.equal(new Set(history.slice(1,3).map(v=>v.name)).size,2);
  assert.equal(await usage(),before+2);
  await call('/v2/runs',{...job,requestId:tasks[0].run_id},202);
  assert.equal(history.length,3);
  for(const t of tasks)await call('/v2/runs/'+t.run_id+'/ack',{});
  await policy(b,{paused:true});
  await call('/ops/runs',{...job,deviceId:b.id},409);
  await policy(b,{disabled:['doubao']});
  await call('/ops/runs',{...job,deviceId:b.id},409);
  await policy(b);
  console.log('PASS concurrent customer runs on separate workers, replay and ACK, pause and platform exclusion');
  disconnect=true;
  const stopped=await call('/ops/runs',{...job,deviceId:a.id},202);
  for(let i=0;i<20 && first.readyState!==WebSocket.CLOSED;i++)await wait(100);
  assert.equal(first.readyState,WebSocket.CLOSED);
  first=await connect('A',DEVICE);
  await complete('/ops/runs/'+stopped.run_id);
  assert.deepEqual(history.slice(3).map(i=>[i.name,i.resume]),[['A',false],['A',true]]);
  assert.equal(await usage(),before+2);
  assert((await devices()).attempts.some(i=>i.resumed && i.deviceId===a.id));
  console.log('PASS broken connection, original worker read-only recovery, no duplicate usage');
  const questions=['虚构园甲的科普活动？','虚构园乙的阅读活动？'];
  const batch=await call('/ops/runs',{...job,questions},202);
  const completed=await complete('/ops/runs/'+batch.run_id);
  assert.deepEqual(completed.results.map(r=>r.question),questions);
  assert.equal(new Set(history.slice(-2).map(h=>h.name)).size,2);
  assert.equal(await usage(),before+2);
  await policy(b,{priority:9});
  const selected=await call('/ops/runs',job,202);
  await complete('/ops/runs/'+selected.run_id);
  assert.equal(history.at(-1).name,'B');
  await policy(b);
  console.log('PASS multi-question distribution, ordering, priority and customer isolation');
  if(process.env.TEST_FLEET_UI){
    const {chromium}=await import('playwright');
    const browser=await chromium.launch({headless:false});
    try{
      const page=await browser.newPage({viewport:{width:1440,height:930}});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.name));
      page.setDefaultTimeout(8500);
      await page.goto(origin);
      assert.equal(await page.inputValue('#username'),'admin');
      await page.fill('#password',ADMIN);
      await page.click('#enter');
      await page.getByRole('link',{name:'采集管理',exact:true}).first().click();
      await page.locator('#devices tbody tr').nth(1).waitFor();
      assert.equal(await page.getByText('接管 Chrome',{exact:true}).count(),0);
      if(process.env.FLEET_SHOTS)await page.screenshot({path:'/out/collectors.png'});
      await page.locator('#devices button').filter({hasText:'详情与配置'}).last().click();
      await page.fill('#priority','6');await page.click('#save-device');
      await page.waitForSelector('#device-editor',{state:'hidden'});
      await page.locator('#devices button').filter({hasText:'测试'}).last().click();
      assert.equal(await page.inputValue('#target'),b.id);
      assert.equal(await page.locator('#target option').count(),3);
      await page.locator('#choices button').filter({hasText:'豆包'}).click();
      await page.fill('#prompt','虚构园有哪些科普活动？');await page.click('#run');
      await page.locator('#results article').first().waitFor();
      assert.equal(history.at(-1).name,'B');
      for(const tab of ['tasks','usage','overview']){
        await page.click('nav a[href="#'+tab+'"]');
        await page.waitForFunction(id=>document.querySelector('nav [aria-current="page"]')?.hash==='#'+id &&
          document.querySelector('#updated').textContent.includes('更新于'),tab);
        if(process.env.FLEET_SHOTS)await page.screenshot({path:'/out/'+tab+'.png'});
      }
      assert.equal(await page.locator('#stats tbody tr').count(),2);
      assert.deepEqual(errors,[]);
      console.log('PASS admin browser navigation, device configuration, directed test and reporting');
    }finally{await browser.close();}
  }
}finally{first.terminate();second.terminate();}
