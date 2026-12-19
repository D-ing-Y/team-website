import { initialHome, validateHome, validatePage } from './dist/content.js';
import { initialPage, keys, withSampleDetails } from './dist/guide.js';
// Only this short-lived process sees the demo switch. The server and GEO keep their real settings.
process.env.SEED_DEMO='true';
const pages = {};
for(const key of keys) {
  const page=key==='admissions'?withSampleDetails(key,{title:'招生简章（演示）', paragraphs:['本页用于演示官网发布流程，所列内容仅供开发联调。']}):initialPage(key);
  if(key==='admissions')page.paragraphs=['这里展示招生信息的查询方式。实际招生对象、时间和报名安排以园方正式通知为准。'];
  if(!page.guide?.demo||!page.guide.visible||!page.guide.items.length)throw Error('Missing demonstration label');
  pages[key]=validatePage(key,page,true);
}
pages.home=validateHome({...initialHome(),description:'本网站正在展示园所首页和入园指引。班级、师资、作息、图片及招生流程均为示例，请以园方正式发布的信息为准。'});
if(!pages.home.badge.includes('演示') || Object.keys(pages).length!==8)throw Error('Incomplete demo');
async function publish(call, pages, expected) {
 const w=await call('/api/admin/workspace');
 if(!w.canManageAccounts||w.home.value.name!==expected || expected!==pages.home.name)throw Error('unexpected website');
 const keys=Object.keys(pages);
 for(const k of keys){
   const d=w[k];
   if(!d||d.version!==0||d.live!==null||d.history.length)throw Error('existing page: '+k);
 }
 for(const k of keys){
   const d=await call('/api/admin/pages/'+k,'PUT',{base:0,live:null,value:pages[k],publish:true});
   if(d?.version!==1 || d?.live!==1)throw Error('published revision missing: '+k)
 }
 console.log('8 pages stored and published')
}
if(process.env.PGDATABASE!=='geo_test_check'||process.env.SITE_NAME!=='云帆科技馆')throw Error('isolated test only');
const origin='http://gateway';
let cookie;
async function call(path,method='GET',body){
 const response=await fetch(origin+path,{method,redirect:'error',headers:{origin, 'X-Site-Editor':'1', 'Content-Type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
 if(!response.ok)throw Error(path+' '+response.status);
 if(response.headers.get('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
 if(response.status!==204)return response.json()
}
await call('/api/admin/session','POST',{username:'admin',password:process.env.SITE_ADMIN_PASSWORD});
try{await publish(call,pages,process.env.SITE_NAME)}finally{await call('/api/admin/session','DELETE')}
