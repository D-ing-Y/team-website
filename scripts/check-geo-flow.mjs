import {request} from 'node:http';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
assert.ok(process.env.PGDATABASE.startsWith('geo_test_'));
let cookie = '';
const headers={authorization:'Bearer '+process.env.GEO_API_KEY};
const call = async(path,method='GET',body,expected=200,extra={})=>{
  const site=path.startsWith('/api');
  const host=site?'127.0.0.1:8082':'127.0.0.1:3001';
  return new Promise((resolve,reject)=>{
    const req=request('http://'+(site?'gateway':'detector:3000')+path,{method,headers:{
      host,origin:'http://'+host,'content-type':'application/json',cookie:site?'':cookie,...extra}},async res=>{
      let data='';
      for await (const chunk of res) data+=chunk;
      if(res.statusCode!==expected) return reject(new Error(path+' expected '+expected+' got '+res.statusCode));
      if(res.headers['set-cookie']) cookie=res.headers['set-cookie'][0].split(';')[0];
      try{resolve(JSON.parse(data))}catch{resolve({})}
    });
    req.on('error',reject);
    req.end(body?JSON.stringify(body):undefined);
  });
};
await call('/ops/config','GET',null,401,headers);
await call('/site/config','GET',null,404);
await call('/v1/runs','POST',{},404,headers);
await call('/v2/platforms','GET',null,403,{...headers,'X-Expected-Customer-Id':randomUUID()});
await call('/ops/login','POST',{username:'DingYi',password:process.env.GEO_ADMIN_PASSWORD},403,{origin:'http://example.invalid'});
await call('/ops/login','POST',{username:'DingYi',password:process.env.GEO_ADMIN_PASSWORD});
assert.ok((await call('/ops/session')).authenticated);
await call('/v2/platforms','GET',null,401);
await call('/ops/config');
const items={questions:['虚构问题甲','虚构问题乙'],platforms:['doubao','qwen','yuanbao']};
const sum=async()=>(await call('/ops/usage')).items.reduce((n,v)=>n+v.valid,0);
const start=await sum();
const trial=await call('/ops/runs','POST',items,202);
await delay(150);
assert.equal((await call('/ops/runs/'+trial.run_id)).finished,6);
assert.equal(await sum(),start);
console.log('管理员、服务凭证边界与内部试问隔离通过');
const s=await call('/api/geo/settings');
const next=await call('/api/geo/settings','PUT',{...items,version:s.version});
assert.equal(next.version,s.version+1);
await call('/api/geo/settings','PUT',{...items,version:s.version},409);
await call('/api/geo/qa/config','GET',null,404);
const statuses=(await call('/api/geo/platforms')).platforms;
assert.deepEqual(statuses.filter(p=>p.available).map(p=>p.platform),['doubao','qwen','yuanbao','kimi','wenxin']);
const total=async()=>(await call('/api/geo/overview')).platforms.reduce((n,p)=>n+p.total,0);
const before=await total();
const payload={...items,requestId:randomUUID()};
const {id}=await call('/api/geo/runs','POST',payload,202);
assert.equal((await call('/api/geo/runs','POST',payload,202)).id,id);
let data;
for(let i=0;i<22;i++){
 data=await call('/api/geo/runs/'+id);
 assert.equal(data.issue,null);
 assert.deepEqual(data.paused,[]);
 assert.ok(data.results.every(item=>item.error===null));
 if(data.status==='completed') break;
 assert.equal(data.status,'running');
 await delay(550);
}
assert.equal(data.status,'completed');
assert.equal(data.finished,6);
assert.equal(data.results.length,6);
assert.equal(data.results.filter(item=>item.answer_status==='empty' && !item.answer).length,1);
assert.equal((await total())-before,5);
assert.equal((await sum())-start,5);
const tasks=await call('/ops/tasks');
const entry=tasks.items.find(t=>t.id===payload.requestId);
assert.equal(entry.valid,5);
assert.equal(entry.acknowledged,true);
assert.equal((await call('/v2/runs','POST',payload,202,headers)).run_id,payload.requestId);
await call('/v2/runs/'+payload.requestId,'GET',null,410,headers);
await call('/v2/runs/'+payload.requestId+'/ack','POST',{},200,headers);
assert.equal((await sum())-start,5);
console.log('网关 → 客户提交 → 独立站 → 6 条原文回传 → 5 条有效统计与计次 → 清理与重复 ACK 通过');
await call('/ops/logout','POST',{});
await call('/ops/config','GET',null,401);
