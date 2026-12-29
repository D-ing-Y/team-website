// 仅对一次性隔离环境运行。使用虚构名册，不上传音频，不调用外部模型。
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const [, ,flag,base]=process.argv;
assert.equal(flag,'--isolated');
assert.equal(process.env.SEED_DEMO,'true');
assert.ok(process.env.CLASSROOM_TEST_PASSWORD);
const origin=new URL(base??'http://gateway').origin;
assert.ok(['localhost','127.0.0.1','gateway'].includes(new URL(origin).hostname));
const root='/api/geo/writer/classroom';
let cookie='';
async function call(path,status=200,data,method=data?'PUT':'GET',from=origin){
  const res=await fetch(origin+path,{method,redirect:'error',headers:{Origin:from,'X-Site-Editor':'1',
    'Content-Type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(data)});
  const content=await res.text();
  assert.equal(res.status,status,method+' '+path+' '+res.status);
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
  if(path.startsWith(root)&&status===200)assert.match(res.headers.get('cache-control'),/no-store/);
  return res.headers.get('content-type')?.includes('application/json')?JSON.parse(content):content;
}
const login='/api/admin/session';
await call(root,401);
await call(login,200,{username:process.env.CLASSROOM_TEST_USER||'admin',password:process.env.CLASSROOM_TEST_PASSWORD},'POST');
await call('/api/geo/session');
await call(root+'?customerId=other',400);
await call(root+'/roster',403,{},'PUT','https://invalid.example');
const create=(kind,name,teacherId)=>call(root+'/roster',200,{kind,name,group:'虚构体验班',teacherId});
const suffix=randomUUID().slice(0,6);
const teacherId=(await create('teacher','带班甲'+suffix)).id;
const other=(await create('teacher','带班乙'+suffix)).id;
const name='测试幼儿'+suffix;
const childId=(await create('child',name,teacherId)).id;
const stranger=(await create('child','测试乙'+suffix,other)).id;
const link=active=>call(root+'/roster',200,{kind:'link',childId,teacherId,active});
const id=randomUUID(),path=root+'/lessons/'+id,history=root+'/lessons?childId='+childId;
const value={teacherId,topic:'私有练习'+suffix,date:'2026-03-04',display:{title:'',text:''},
  clips:[{speaker:'teacher',text:name+'，你扶住了壶底。',childId,verified:true,skip:false}],
  observations:[{childId,behavior:'扶壶',feedback:'老师回应',note:'内部记录'+suffix,checked:true}]};
const save=(base,action,status=200,extra={})=>call(path,status,{base,action,value,reviewed:true,...extra});
const draft=await save(0,'draft');
assert.equal(draft.archived,false);
assert.equal((await call(history)).items.length,0);
await save(0,'draft',409);
await save(1,'archive',400,{reviewed:false});
await save(1,'archive',400,{value:{...value,clips:[{...value.clips[0],verified:false}]}});
await save(1,'archive',400,{value:{...value,clips:[{...value.clips[0],childId:stranger}]}});
await save(1,'publish',400);
const archived=await save(1,'archive');
assert.equal(archived.version,2);
assert.equal((await call(history)).items[0].note,value.observations[0].note);
assert.equal((await call(root+'/lessons?childId='+stranger)).items.length,0);
await link(false);
assert.equal((await call(history)).items.length,1);
await save(2,'archive',400);
await link(true);
await call(root+'/compose',400,{kind:'observation',reviewed:true,text:name});
await call(root+'/compose',400,{kind:'observation',reviewed:false,text:'测试'});
if(!(await call(root)).models.observation)await call(root+'/compose',503,{kind:'observation',reviewed:true,text:'教师观察'});
for(const [audioEvidence,audioReviewed] of [[name,true],['已脱敏',false]]){
  await call('/api/geo/writer/generate',400,{topic:'测试',audioEvidence,audioReviewed},'POST');
}
console.log('鉴权、同源、版本冲突、带班关系、草稿隔离、归档、送模前校验通过');
const display={title:'教学过程'+suffix,text:'孩子用手扶住壶底。<b>演示</b>'};
await save(2,'publish',400,{display,reviewed:false});
await save(2,'publish',400,{display:{...display,text:name}});
await save(2,'publish',400,{display:{...display,title:'联系方式 13800000000'}});
assert.equal((await call(path)).version,2);
const [a,b]=await Promise.all([save(2,'publish',200,{display}),call(history)]);
assert.equal(a.live,true);assert.equal(b.items.length,1);
await save(2,'archive',409);
await save(3,'archive',400);
await save(2,'withdraw',409);
const guide=await call('/api/guide');
assert.deepEqual(guide.teaching.find(row=>row.title===display.title),display);
for(const text of [JSON.stringify(guide),await call('/day')]){
  assert.ok(text.includes(display.title));
  for(const privateText of [id,childId,name,value.topic,value.observations[0].note])assert.ok(!text.includes(privateText));
}
assert.ok((await call('/day')).includes('&lt;b&gt;演示&lt;/b&gt;'));
assert.ok(!JSON.stringify(await call('/api/activities')).includes(display.title));
assert.ok(!JSON.stringify(await call('/api/geo/writer')).includes(display.title));
assert.equal((await save(3,'withdraw')).live,false);
assert.ok(!(await call('/day')).includes(display.title));
assert.equal((await call(history)).items.length,1);
await call(login,204,undefined,'DELETE');
await call(root,401);await call('/api/geo/session',401);await call('/api/admin/workspace',401);
console.log('独立展示、脱敏、文本转义、活动隔离、下架、保留私有档案、退出登录通过');
