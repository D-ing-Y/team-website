// The replay fixture has a local-only API, fake AI providers and a disposable PostgreSQL database.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from 'pg';

const origin='http://127.0.0.1:3001';
const customers='/ops/customers';
const bearer=(key:string)=>({authorization:'Bearer '+key});
const digest=(key:string)=>createHash('sha256').update(key).digest('hex');

export async function checkCustomerAccess() {
  assert.match(process.env.PGDATABASE || '',/^geo_test_[a-z0-9_]+$/);
  let cookie='';
  async function call(path:string, expected:number | number[]=200, body?:object,
    headers:Record<string,string>={}, method=body?'POST':'GET') {
    const response=await fetch(origin+path,{method,headers:{
      origin,'content-type':'application/json',...(path.startsWith('/ops/') ? {cookie} : {}),...headers,
    },body:body && JSON.stringify(body),redirect:'error'});
    const status=response.status;
    assert.ok([expected].flat().includes(status),method+' '+path+' HTTP '+status+', expected '+expected);
    assert.equal(response.headers.get('cache-control'),'no-store');
    if (path==='/ops/login') {
      cookie=response.headers.get('set-cookie')?.split(';')[0] || '';
      assert.ok(cookie);
    }
    // Never include a response body or credentials in assertion diagnostics.
    const payload=await response.json();
    const visible=status===201 ? payload.customer : payload;
    if (status===201) assert.deepEqual(Object.keys(payload).sort(),['apiKey','customer']);
    assert.ok(!/[a-f0-9]{64}|apiKey|digest/i.test(JSON.stringify(visible)));
    return {status,payload};
  }

  const input={name:'虚构研发园 '+randomUUID().slice(0,8),kind:'development',allowedIps:['127.0.0.1']};
  const primary=bearer(process.env.GEO_API_KEY!);
  await call(customers,401);
  await call(customers,401,input,primary);
  await call('/ops/login',200,{username:'DingYi',password:process.env.GEO_ADMIN_PASSWORD});
  const initial=(await call(customers)).payload.customers;
  assert.ok(initial.some((row:{kind:string})=>row.kind==='production'));
  await call(customers,403,input,{origin:'https://example.invalid'});
  for(const invalid of [{id:randomUUID()},{name:' '},{kind:'unknown'},{allowedIps:['0.0.0.0/0']},{allowedIps:['256.1.1.1']}]) {
    await call(customers,400,{...input,...invalid});
  }
  const created=(await call(customers,201,input)).payload;
  const key=created.apiKey;
  let customer=created.customer;
  assert.ok(/^[a-f0-9]{64}$/.test(key) && customer.credentialActive && customer.credentialIssuedAt);
  assert.equal(customer.kind,'development');
  assert.equal(customer.status,'active');
  const id=customer.id;
  const item=customers+'/'+id;
  await call(item,400,{...input,kind:'production',status:'active',version:customer.version},{},'PUT');
  const dev=bearer(key);
  const platforms='/v2/platforms';
  const runs='/v2/runs';
  const task={requestId:randomUUID(),questions:['虚构问题甲','虚构问题乙'],platforms:['doubao','qwen','yuanbao']};
  const path=runs+'/'+task.requestId;
  const update=async(status:string,allowedIps:string[])=>{
    const settings={name:'已编辑的'+input.name,status,allowedIps,version:customer.version};
    customer=(await call(item,200,settings,{},'PUT')).payload;
    assert.equal(customer.status,status);
    assert.equal(customer.name,settings.name);
    assert.deepEqual(customer.allowedIps,allowedIps);
    assert.ok(customer.version>settings.version);
    await call(item,409,settings,{},'PUT');
  };
  await call(platforms,200,undefined,{...dev,'x-expected-customer-id':id});
  await call(platforms,403,undefined,{...primary,'x-expected-customer-id':id});
  await update('active',['192.0.2.44']);
  await call(platforms,403,undefined,{...dev,'x-forwarded-for':'192.0.2.44','x-real-ip':'192.0.2.44'});
  await update('active',[]);
  await call(runs,202,task,dev);
  await call(runs,202,task,dev);
  for (let n=0;n<100;n++) {
    const {payload}=await call(path,200,undefined,dev);
    if (payload.finished===6) break;
    await delay(100);
  }
  await call(path,404,undefined,primary);
  await update('paused',[]);
  const paused=(await call(platforms,200,undefined,dev)).payload.platforms;
  assert.ok(paused.length>0 && paused.every((item:{available:boolean})=>item.available===false));
  await call(runs,403,{...task,requestId:randomUUID()},dev);
  assert.equal((await call(path,200,undefined,dev)).payload.finished,6);
  await call(path+'/ack',200,{},dev);
  await update('disabled',[]);
  await call(platforms,401,undefined,dev);
  await update('active',[]);
  await call(platforms,200,undefined,dev);

  // A repeated click with the same version must not revoke the just-issued credential.
  const rotate=()=>call(item+'/credentials',[201,409],{version:customer.version});
  const rotations=await Promise.all([rotate(),rotate()]);
  assert.deepEqual(rotations.map(r=>r.status).sort(),[201,409]);
  const issued=rotations.find(r=>r.status===201)!.payload;
  assert.ok(/^[a-f0-9]{64}$/.test(issued.apiKey) && issued.apiKey!==key);
  await call(platforms,401,undefined,dev);
  await call(platforms,200,undefined,bearer(issued.apiKey));
  await call(item+'/revoke',409,{version:customer.version});
  const revoked=(await call(item+'/revoke',200,{version:issued.customer.version})).payload;
  assert.equal(revoked.credentialActive,false);
  await call(platforms,401,undefined,bearer(issued.apiKey));
  const reissued=(await call(item+'/credentials',201,{version:revoked.version})).payload;
  await call(platforms,200,undefined,bearer(reissued.apiKey));
  const list=(await call(customers)).payload.customers;
  assert.ok(list.some((row:{id:string})=>row.id===id));

  const reader=new Client({user:'detection_reader',password:process.env.GEO_READER_PASSWORD});
  await reader.connect();
  try {
    const {rows}=await reader.query('SELECT digest, revoked_at IS NULL AS active FROM service_credentials WHERE customer_id=$1',[id]);
    assert.equal(rows.length,3);
    for (const secret of [key,issued.apiKey,reissued.apiKey]) {
      assert.equal(rows.find(row=>row.digest===digest(secret))?.active,secret===reissued.apiKey);
    }
    const grants=await reader.query(`SELECT has_any_column_privilege(current_user,rel,'INSERT,UPDATE') AS writable
      FROM unnest(ARRAY['customers','service_credentials']) rel`);
    assert.ok(grants.rows.every(row=>!row.writable));
    const denied=await reader.query(`SELECT
      has_column_privilege('detection_writer','customers','kind','UPDATE') AS reclassify,
      has_column_privilege('detection_writer','service_credentials','digest','UPDATE') AS replace,
      has_table_privilege('detection_writer','customers','DELETE') AS remove`);
    assert.deepEqual(denied.rows,[{reclassify:false,replace:false,remove:false}]);
  } finally { await reader.end(); }

  // Customer and platform filters must still work after a key is replaced or revoked.
  await call('/ops/usage?kind=unknown',400);
  const filter='/ops/usage?start=2000-01-01&customerId='+id+'&kind=';
  assert.equal((await call(filter+'production')).payload.items.length,0);
  const usage=(await call(filter+'development')).payload;
  assert.ok(usage.customers.some((c:{id:string;kind:string})=>c.id===id && c.kind==='development'));
  assert.equal(new Set(usage.items.map((row:{platform:string})=>row.platform)).size,3);
  assert.ok(usage.items.every((row:{customerId:string;kind:string})=>row.customerId===id && row.kind==='development'));
  assert.equal(usage.items.reduce((n:number,row:{valid:number})=>n+row.valid,0),5);
  const byPlatform=(await call(filter+'development&platform=yuanbao')).payload.items;
  assert.ok(byPlatform.every((row:{platform:string})=>row.platform==='yuanbao'));
  assert.equal(byPlatform.reduce((n:number,row:{failed:number})=>n+row.failed,0),1);
  await call('/ops/logout',200,{});
  await call(item+'/credentials',401,{version:reissued.customer.version},bearer(reissued.apiKey));
  console.log('客户授权、来源限制、暂停补取、并发轮换、撤销补发、摘要存储和分类用量通过');
}
