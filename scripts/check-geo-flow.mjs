import {request} from 'node:http';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
assert.ok(process.env.PGDATABASE.startsWith('geo_test_'));
let opsCookie = '', siteCookie = '';
const headers={authorization:'Bearer '+process.env.GEO_API_KEY};
const call = async(path,method='GET',body,expected=200,extra={})=>{
  const site=path.startsWith('/api');
  const host=site?'school.example.test:8082':'127.0.0.1:3001';
  return new Promise((resolve,reject)=>{
    const req=request('http://'+(site?'gateway':'detector:3000')+path,{method,headers:{
      host,origin:'http://'+host,'content-type':'application/json',cookie:site?siteCookie:opsCookie,
      ...(site?{'x-site-editor':'1'}:{}),...extra}},async res=>{
      let data='';
      for await (const chunk of res) data+=chunk;
      if(res.statusCode!==expected) return reject(new Error(path+' expected '+expected+' got '+res.statusCode));
      if(res.headers['set-cookie']){
        const cookie=res.headers['set-cookie'][0].split(';')[0];
        if(site) siteCookie=cookie;
        else opsCookie=cookie;
      }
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
await call('/ops/login','POST',{username:'admin',password:process.env.GEO_ADMIN_PASSWORD},403,{origin:'http://example.invalid'});
await call('/ops/login','POST',{username:'DingYi',password:process.env.GEO_ADMIN_PASSWORD},401);
await call('/ops/login','POST',{username:'admin',password:process.env.SECOND_KEY},401);
await call('/ops/login','POST',{username:'admin',password:process.env.GEO_ADMIN_PASSWORD});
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
// The internal collector must not accept browser traffic even on the Docker network.
assert.equal((await fetch('http://collector:3000/api/geo/platforms')).status,403);
const brandPath='/api/geo/brands';
assert.equal((await fetch('http://collector:3000'+brandPath, {
  method:'PUT', headers:{'content-type':'application/json'}, body:JSON.stringify({version:0,competitors:[]}),
})).status,403);
const checkDenied=async status=>{
  for(const path of ['session','overview','mentions','brands','sentiment','citations','evidence','answers','settings','platforms','runs','runs/'+randomUUID()])
    await call('/api/geo/'+path,'GET',null,status);
  await call('/api/geo/settings','PUT',items,status);
  await call(brandPath,'PUT',{version:0,competitors:[]},status);
  await call('/api/geo/runs','POST',{...items,requestId:randomUUID()},status);
};
await checkDenied(401);
await call('/api/geo/overview','GET',null,401,headers);
await call('/api/geo/platforms','GET',null,401,{cookie:opsCookie});
await call('/api/admin/session','POST',{username:'AdMiN',password:process.env.SITE_ADMIN_PASSWORD});
const ownerCookie=siteCookie;
const editor='test-editor';
for (const action of ['invite','reset']) await call('/api/admin/accounts','POST',{username:editor,action},403);
siteCookie='';
const denied=await call('/api/admin/activate','POST',{username:editor,token:randomUUID(),password:randomUUID()},403);
assert.match(denied.message,/信息科管理员/);
await call('/api/admin/workspace','GET',null,401);
await checkDenied(401);
siteCookie=ownerCookie;
assert.equal((await call('/api/admin/workspace')).username,'admin');
assert.equal((await call('/api/geo/session')).username,'admin');
for (const headers of [{origin:'null'},{origin:'https://invalid.example'},{'sec-fetch-site':'cross-site'}]) {
  const failure=await call('/api/geo/session','GET',null,403,headers);
  assert.match(failure.message,/本站管理页/);
}
await call('/api/geo/settings','PUT',items,403,{origin:'null'});
await call('/api/geo/settings','PUT',items,403,{origin:'https://example.invalid'});
await call('/api/geo/settings?customer_id=untrusted','GET',null,400);
await call('/api/geo/settings','PUT',items,400,{'content-type':'text/plain'});
await call('/api/geo/runs','POST',items,403,{'x-site-editor':''});
for (const extra of [{origin:'https://example.invalid'},{'sec-fetch-site':'cross-site'},{'x-site-editor':''}])
  await call(brandPath,'PUT',{version:0,competitors:[]},403,extra);
await call(brandPath,'PUT',{version:0,competitors:[]},400,{'content-type':'text/plain'});
console.log('工作台匿名、普通编辑、跨站写入、检测站会话与内部写入服务隔离通过');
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

// The Kimi answer from the browser run was recorded before this brand was monitored.
const initial=await call(brandPath);
const original=initial.ranking.slice(1).map(row=>row.brand);
const ten=['星澜天文馆', ...Array.from({length:9},(_,i)=>'虚构科技馆'+i)];
const change={version:initial.version, competitors:ten};
await call(brandPath+'?owner=other','PUT',change,400);
for (const body of [
  {competitors:[]}, {...change,version:-1}, {...change,version:1.5}, {...change,owner:'other'},
  ...[null, '星澜天文馆', [5], [''], ['   '], ['虚'.repeat(101)], ['甲|乙'], ['甲\n乙'], ['***'],
    [' '+initial.brand+' '], ['星澜天文馆',' 星澜天文馆 '], ['Ｆoo','foo'], [...ten,'第十一馆']]
    .map(competitors=>({...change,competitors})),
]) await call(brandPath,'PUT',body,400);
const saveBrands=(version,competitors)=>call(brandPath,'PUT',{version,competitors});
const saved=await saveBrands(initial.version,ten.map(name=>' '+name+' '));
assert.equal(saved.version,initial.version+1);
assert.deepEqual(saved.competitors,ten);
await call(brandPath,'PUT',{version:initial.version,competitors:[]},409);
const snapshot=await call(brandPath+'?platforms=kimi');
assert.equal(snapshot.version,saved.version);
assert.deepEqual(snapshot.ranking.map(row=>row.brand),[initial.brand,...ten]);
assert.equal(snapshot.total,2);
assert.equal(snapshot.ranking[1].mentions,1);
assert.equal(snapshot.ranking[1].first,50);
assert.equal(snapshot.trend.find(day=>day.total).rates[1],50);
const overview=await call('/api/geo/overview?platform=kimi');
assert.equal(overview.ranking.find(row=>row.brand===ten[0]).first,50);
const leaders=async()=>(await call('/api/geo/mentions?platforms=kimi')).rows.flatMap(row=>row.leaders);
assert.deepEqual(await leaders(),[ten[0]]);
const cleared=await saveBrands(saved.version,[]);
assert.deepEqual((await call(brandPath)).ranking.map(row=>row.brand),[initial.brand]);
assert.deepEqual(await leaders(),[]);
const renamed = [
  {name:'云帆展览中心', aliases:['云帆科技馆','云帆']},
  {name:'星澜探索中心', aliases:['星澜天文馆','星澜']},
];
const profiled = {version:cleared.version,profiles:renamed};
for (const profiles of [
  [], null, [{name:'测试'}], [{name:'旧馆',aliases:null}],
  [{name:'云帆馆',aliases:['云帆馆']}], [{name:'云帆馆',aliases:['同名']},{name:'同名',aliases:[]}],
  [{name:'馆',aliases:['A','Ａ']}], [{name:'馆',aliases:Array.from({length:11},(_,i)=>'馆'+i)}],
  ...['', ' ', '一\n二','甲｜乙','甲'.repeat(101)].map(n=>[{name:'云帆馆',aliases:[n]}]),
]) await call(brandPath,'PUT',{...profiled,profiles},400);
await call(brandPath,'PUT',{...profiled,owner:'other'},400);
await call(brandPath,'PUT',{...profiled,competitors:[]},400);
const aliasSave=await call(brandPath,'PUT',profiled);
assert.deepEqual(aliasSave.profiles,renamed);
await call(brandPath,'PUT',profiled,409);
await call(brandPath,'PUT',{version:aliasSave.version,competitors:[]},409);
const historical=await call(brandPath+'?platforms=kimi');
assert.deepEqual(historical.profiles,renamed);
assert.equal(historical.brand,renamed[0].name);
assert.equal(historical.total,snapshot.total);
assert.equal(historical.ranking[0].mentions,snapshot.ranking[0].mentions);
assert.equal(historical.ranking[1].mentions,1);
assert.equal(historical.ranking[1].first,50);
assert.deepEqual(await leaders(),[renamed[1].name]);
assert.equal((await call('/api/geo/overview?platform=kimi')).brand,renamed[0].name);
for(const path of ['sentiment','citations']){
  assert.equal((await call('/api/geo/'+path)).brand,renamed[0].name);
}
await call(brandPath,'PUT',{version:aliasSave.version,profiles:initial.profiles});
assert.deepEqual((await call(brandPath)).ranking,initial.ranking);
assert.deepEqual(await call('/api/geo/settings'),next);
assert.equal((await total()),initial.total);
assert.equal((await sum())-start,5);
console.log('品牌名称和别名校验、10 个竞品、旧客户端保护、改名后历史去重与恢复、无额外计次通过');
await call('/api/admin/session','DELETE',null,204);
siteCookie=ownerCookie;
await call('/api/admin/workspace','GET',null,401);
await call('/api/geo/overview','GET',null,401);
// Logging out from either UI must remain possible even during frequent session changes.
for(let i=0;i<12;i++) await call('/api/admin/session','DELETE',null,204);
await call('/ops/logout','POST',{});
await call('/ops/config','GET',null,401);
