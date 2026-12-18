import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { envelope, QuarkBridge } from '../../../packages/shared/quark/bridge.js';
import { createQuark } from '../../../packages/shared/quark/server.js';

const question='虚构科技馆的科普题';
const key='batch:qwen:0';
const poll={kind:'poll',state:'ready',path:'/quarkchat'};
const path='/quarkchat/abc';
function setup() {
  const bridge=new QuarkBridge(), client=randomUUID();
  const exchange=(event:object,document='one',owner=client)=>bridge.exchange(envelope.parse({client:owner,document,event}));
  const ask=(resume=false)=>bridge.ask(question,{key,resume},3000,new AbortController().signal);
  return {bridge,exchange,ask};
}
test('夸克只接受单个本机接收器，交还前不派题，不确定状态不再次发送',async t=>{
  const {bridge,exchange,ask}=setup();
  t.after(()=>bridge.onModuleDestroy());
  assert.equal(bridge.status().state,'offline');
  exchange(poll);
  assert.equal(exchange(poll,'two',randomUUID()).ok,false);
  const first=ask();
  exchange(poll);
  assert.equal(exchange({kind:'boundary',key}).ok,true);
  assert.equal(exchange({kind:'boundary',key}).ok,false);
  bridge.control('open');
  assert.equal((await first).error,'login_after_send');
  assert.equal('job' in exchange(poll),false);
  exchange({...poll,state:'verification'});
  assert.equal(bridge.control('close').held,true);
  exchange(poll);
  assert.equal(bridge.control('close').ready,true);
  const retry=ask(true);
  const job=exchange(poll);
  assert.ok('job' in job && job.job.resume);
  assert.equal(exchange({kind:'boundary',key}).ok,false);
  exchange({kind:'bound',key,path,turn:'turn'});
  assert.equal(envelope.safeParse({client:randomUUID(),document:'one',event:{kind:'reload',key}}).success,false);
  exchange({...poll,path},'two');
  assert.ok(exchange({kind:'bound',key,path,turn:'turn'},'two').ok);
  const data={kind:'result',key,turn:'turn',ref:'ref',text:'正文',total:1,
    links:[{url:'https://example.com/',title:'资料'},{url:'file:///tmp/bad',title:'无效'}]};
  assert.ok(exchange(data,'two').ok);
  const result=await retry;
  assert.equal(result.search_status,'verified');
  assert.equal(result.sources.length,1);
  assert.deepEqual(await ask(),result);
  assert.ok(exchange(data,'two').ok);
  assert.equal('job' in exchange(poll),false);
});
test('未找到提交记录或收到错轮结果时终止，重启后不能用 resume 重新派题',async t=>{
  const {bridge,exchange,ask}=setup();
  t.after(()=>bridge.onModuleDestroy());
  exchange(poll);
  assert.equal((await ask(true)).error,'continuation_lost');
  const request=ask();
  exchange(poll);
  exchange({kind:'boundary',key});
  exchange({kind:'bound',key,path,turn:'one'});
  exchange({kind:'bound',key,path,turn:'another'});
  assert.equal((await request).error,'continuation_lost');
});
test('夸克容器接口复用工作进程鉴权，拒绝无凭证、非法动作和无任务键的请求',async t=>{
  const token=randomUUID();
  const app=await createQuark(token);
  t.after(()=>app.close());
  await app.listen(0,'127.0.0.1');
  const base=await app.getUrl();
  const headers={authorization:'Bearer '+token,'content-type':'application/json'};
  const send=(p:string,body:object)=>fetch(base+p,{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await fetch(base+'/health')).status,200);
  assert.equal((await fetch(base+'/ready')).status,401);
  assert.equal((await fetch(base+'/exchange',{method:'POST'})).status,401);
  assert.equal((await send('/ask',{platform:'qwen',question})).status,400);
  assert.equal((await send('/takeover',{action:'connect'})).status,400);
  assert.equal((await send('/exchange',{client:randomUUID(),document:'tab',event:poll})).status,200);
  assert.equal((await (await fetch(base+'/ready',{headers})).json() as {ready:boolean}).ready,true);
});
