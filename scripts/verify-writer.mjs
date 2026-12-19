// 只在全新隔离副本运行。默认不请求外部模型。--with-model 使用虚构内容和一张合成色块图。
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {invite,setPassword} from './dist/accounts.js';
assert.equal(process.argv[2],'--isolated');
assert.equal(process.env.SEED_DEMO,'true');
const origin='http://gateway';
const writer='/api/geo/writer';
const id=randomUUID(), path=writer+'/articles/'+id, pub='/api/activities/'+id, url='/activities/'+id;
const imagePath='/api/images/';
let cookie='';
async function call(path, status=200, data, method=data?'POST':'GET', from=origin) {
  const form=data instanceof FormData;
  const response=await fetch(origin+path,{method,headers:{Origin:from,'X-Site-Editor':'1',
    ...(cookie?{cookie}:{}),...(form?{}:{'content-type':'application/json'})},
    body:form?data:JSON.stringify(data),signal:AbortSignal.timeout(115000)});
  assert.equal(response.status,status,method+' '+path+' yielded '+response.status);
  if (response.headers.get('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
  if (response.headers.get('content-type')?.includes('application/json')) return response.json();
  return response.text();
}
const put=(doc,action,value,status=200,reviewed=true)=>call(path,status,
  {base:doc?.version??0,live:doc?.live??null,action,value,reviewed},'PUT');
await call(writer,401);await call(writer+'/generate',401,{topic:'联调'});
await call('/api/admin/activate',200,{username:'admin',password:randomBytes(20).toString('hex'),...invite('admin',false)});
const owner=cookie;
const editor='writer-test';
await call('/api/admin/accounts',403,{username:editor,action:'invite'});
const invitation=invite(editor,false);
const legacy={username:editor,password:randomBytes(20).toString('hex')};
cookie='';
await call('/api/admin/activate',403,{...legacy,token:invitation.token});
await setPassword(editor,legacy.password,invitation);
await call('/api/admin/session',403,legacy);
await call(writer,401); await put(null,'publish',{},401); await call(writer+'/generate',401,{topic:'联调'});
cookie=owner;
await call(writer+'/generate',403,{topic:'联调'},'POST','https://invalid.example');
await call(writer+'/generate',400,{topic:' '});
await call(writer+'/generate',400,{topic:'测试',images:[randomUUID()]});
await call(writer+'/generate',400,{topic:'测试',images:[randomUUID()],allowImages:true});
await call(writer+'?customerId=other',400);await call(writer+'?page=0',400);
const state=await call(writer);
assert.deepEqual(Object.keys(state).sort(),['articles','images','more','ready']);
assert.equal(state.articles.length,0);
const img=new FormData();
const png=await sharp({create:{width:240,height:160,channels:3,background:'#dd7536'}}).png().toBuffer();
img.append('file',new Blob([png],{type:'image/png'}),'sample.png');
img.append('title','测试色块');img.append('permission','自制虚构色块');
const asset=await call('/api/admin/images',201,img);
console.log('登录与同源保护、普通编辑禁止访问、材料与授权校验通过');
if (process.argv.includes('--with-model')) {
  assert.ok(state.ready);
  for (const [input,expected] of [
    [{topic:'亲子阅读时怎样留出等待的时间'},'insight'],
    [{topic:'树叶拓印',plan:'计划准备叶片与纸，邀请家庭尝试拓印。'},'notice'],
    [{topic:'寻找暖色',notes:'老师展示了一张橙色色卡，孩子们把它与桌上的画纸对照。',images:[asset.id],allowImages:true},'review'],
  ]) {
    const {drafts}=await call(writer+'/generate',200,input);
    assert.equal(drafts.length,2);
    assert.notEqual(drafts[0].body,drafts[1].body);
    assert.ok(drafts.every(d=>d.title && d.body && d.summary && d.category===expected));
    assert.ok(drafts.every(d=>d.photos.every(p=>input.images?.includes(p.id))));
    if (input.images) assert.ok(drafts.some(d=>d.photos.some(p=>p.id===asset.id && p.alt)));
    console.log(expected,'two drafts',drafts.map(d=>[d.body.length,d.photos.length]));
  }
  assert.equal((await call(writer)).articles.length,0);
} else if (!state.ready) await call(writer+'/generate',503,{topic:'仅测试未启用'});
const value={category:'review',title:'虚构活动 '+id,summary:'色卡和观察',body:'第一段\n\n第二段 <b>示例</b>',
  photos:[{id:asset.id,after:1,caption:'测试图注',alt:'色块'}],checks:['只给编辑看'],plan:'保密策划案'};
const draft=await put(null,'save',value);
assert.equal(draft.live,null);assert.equal(draft.version,1);assert.ok(!draft.value.checks && !draft.value.plan);
await call(pub,404);await call('/api/pages?path='+url,404);await call(imagePath+asset.id,404);
assert.ok(!(await call('/')).includes(id));
await put(null,'publish',value,409);await put(draft,'publish',value,400,false);
await put(draft,'publish',{...value,photos:[...value.photos,...value.photos]},400);
const live=await put(draft,'publish',value);
assert.equal(live.version,1);assert.equal(live.live,1);assert.equal(live.id,id);
assert.equal((await call(pub)).photos[0].id,asset.id);
assert.equal((await call('/api/activities?category=review')).articles[0].id,id);
assert.equal((await call('/api/activities?category=notice')).articles.length,0);
await call('/api/activities?category=private',400);
await call(imagePath+asset.id);
const html=await call(url);
assert.ok(html.includes('&lt;b&gt;示例&lt;/b&gt;') && html.includes('测试图注'));
assert.ok(!html.includes('保密策划案') && !html.includes('只给编辑看'));
for(const route of ['/','/activities']) assert.ok((await call(route)).includes(url));
const next=await put(live,'save',{...value,title:'第二版'});
assert.equal(next.version,2);assert.equal(next.live,1);assert.equal((await call(pub)).title,value.title);
await put(live,'withdraw',undefined,409);
await call('/api/admin/images/'+asset.id,204,undefined,'DELETE');
await call(imagePath+asset.id,404);assert.equal((await call(pub)).photos.length,0);
await put(next,'publish',value,400);
const withdrawn=await put(next,'withdraw');
assert.equal(withdrawn.live,null);await call(pub,404);await call('/api/pages?path='+url,404);
assert.ok(!(await call('/')).includes(id));
const renewed=await put(withdrawn,'publish',{...value,photos:[]});
assert.equal(renewed.live,3);await put(renewed,'withdraw');
console.log('编辑、草稿隔离、手工确认、版本冲突、首页与详情、转义、图片撤回、下架与再发布通过');
