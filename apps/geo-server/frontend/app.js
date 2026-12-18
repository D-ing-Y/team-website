import { $, icon, button, call, logo, element, names, web, message, toast } from './common.js';
import { openLogin } from './login.js';
import { showResults } from './results.js';

for (const item of document.querySelectorAll('[data-icon]')) item.replaceWith(icon(item.dataset.icon));
const ids=Object.keys(names);
const selected=new Set();
const states=Object.fromEntries(ids.map(id=>[id,'loading']));
const modal=$('modal');
const initial=$('results').firstElementChild;
let configs={},running=false,current,stopLogin,watchId,lastRun;
const stateNames={idle:'未登录',login:'未登录',ready:'已登录',loading:'检查中',offline:'未连接',busy:'使用中',configured:'已配置',empty:'未配置'};
const ready=id=>['ready','configured'].includes(states[id]);
function update(id,state) {
  const was=ready(id);
  states[id]=state;
  if(!was && ready(id)) selected.add(id);
  if(!ready(id)) selected.delete(id);
}
function applyConfig(config) {
  configs=config;
  update('deepseek',configs.deepseek.configured?'configured':'empty');
}
function repaint() {
  $('providers').replaceChildren();
  $('choices').replaceChildren();
  $('count').textContent=ids.filter(ready).length+' / 4';
  for(const id of ids){
    const card=element('article','card '+id);
    const head=element('div','cardtitle'),avatar=element('div','avatar'),title=element('div');
    avatar.append(logo(id));
    title.append(element('h3','',names[id]),element('small','',web(id)?'网页账号':'官方 API'));
    const status=element('span','state dot '+(ready(id)?'ok':states[id]==='offline'?'bad':''),stateNames[states[id]]);
    head.append(avatar,title,status);
    const row=element('div','row');
    const label=web(id)?(ready(id)?'断开账号':'登录账号'):(ready(id)?'更换 API':'配置 API');
    const action=button(label,'secondary',()=>configure(id),web(id)?(ready(id)?'login':'qr'):'key');
    action.setAttribute('aria-label',names[id]+' · '+label);
    action.disabled=(running && (ready(id)||!web(id))) || (!web(id)&&!configs[id]);
    row.append(action);
    card.append(head,row);
    $('providers').append(card);
    const pick=button(names[id],'',()=>{
      if(!ready(id)) {configure(id);return;}
      if(selected.has(id)) selected.delete(id); else selected.add(id);
      message('error');repaint();
    });
    const tick=element('span','tick');tick.append(icon('check'));pick.prepend(tick);
    pick.setAttribute('aria-pressed',String(selected.has(id)));
    if(!ready(id)) pick.title='先连接'+names[id];
    pick.disabled=running||(!web(id)&&!configs[id]);
    $('choices').append(pick);
  }
  $('run').disabled=running;
  $('run').lastElementChild.textContent=running?'测试中…':'开始测试';
  $('refresh').disabled=running || $('refresh').classList.contains('spin');
  for(const id of ['example','clear','prompt']) $(id).disabled=running;
}
async function refresh() {
  $('refresh').classList.add('spin');$('refresh').disabled=true;
  try {
    applyConfig(await call('config'));
    $('service').className='health dot ok';$('service').textContent='本机服务在线';
  }catch(e) {
    $('service').className='health dot bad';$('service').textContent='连接异常';
    message('error',e.message);
  }
  repaint();
  await Promise.all(ids.filter(web).map(async id=>{
    try {
      const data=await call('login/'+id);
      if(!modal.open||id!==current) update(id,data.state);
    }catch { update(id,'offline'); }
  }));
  $('refresh').classList.remove('spin');repaint();
}
function open(id,pane,heading){
  current=id;
  for(const name of ['guide','key-form','web-login','confirm']) $(name).hidden=pane!==name;
  modal.classList.toggle('login',pane==='web-login');
  $('modal-title').textContent=heading;
  const mark=$('modal-logo');mark.hidden=!id;
  if(id) mark.src=logo(id).src;
  message('dialog-error');message('error');
  if(!modal.open)modal.showModal();
}
function hideSecret() {
  $('api-key').type='password';
  $('reveal').replaceChildren(icon('eye'));
  $('reveal').setAttribute('aria-label','显示密钥');
}
function configure(id) {
  if(!web(id)){
    if(!configs[id]) return message('error','请先刷新连接状态。');
    $('key-form').reset();hideSecret();
    $('model').value=configs[id].model;
    $('remove').hidden=!ready(id);
    open(id,'key-form',names[id]+' API 配置');
    $('api-key').focus();return;
  }
  if(ready(id)){confirmRemoval(id);return;}
  open(id,'web-login','登录'+names[id]);
  stopLogin=openLogin(id,()=>{
    update(id,'ready');modal.close();repaint();toast(names[id]+' 已登录');
  });
}
function confirmRemoval(id) {
  $('confirm-text').textContent=web(id)?'断开后，本工作区需重新登录该账号。此操作不会在平台上注销账号，也不会删除服务器上的历史浏览器目录。':'将移除此工作区保存的密钥。下次测试前需要重新配置。';
  $('yes').textContent=web(id)?'确认断开':'确认移除';
  open(id,'confirm',(web(id)?'断开':'移除')+names[id]+(web(id)?'账号':'配置'));
}
$('modal').onclose=()=>{
  stopLogin?.();stopLogin=undefined;current=undefined;
  $('key-form').reset();hideSecret();
};
$('close').onclick=$('cancel').onclick=$('no').onclick=()=>modal.close();
$('help').onclick=()=>open(null,'guide','使用说明');
$('refresh').onclick=()=>{message('error');void refresh();};
$('remove').onclick=()=>confirmRemoval(current);
$('reveal').onclick=()=>{
  if($('api-key').type==='text') {hideSecret();return;}
  $('api-key').type='text';$('reveal').replaceChildren(icon('hide'));
  $('reveal').setAttribute('aria-label','隐藏密钥');
};
$('key-form').onsubmit=async e=>{
  e.preventDefault();
  const id=current;
  $('save').disabled=true;
  try{
    const key=$('api-key').value.trim(),model=$('model').value.trim();
    if(!key||!model) throw new Error('请填写密钥和模型名称。');
    applyConfig(await call('config/'+id,'PUT',{key,model}));
    if(current===id)modal.close();
    repaint();toast(names[id]+' 已保存，可发送问题验证');
  }catch(e){message('dialog-error',e.message);}
  finally{$('save').disabled=false;}
};
$('yes').onclick=async()=>{
  const id=current;
  $('yes').disabled=true;
  try{
    if(web(id)){
      const state=await call('login/'+id,'POST',{action:'disconnect'});
      if(state.state!=='idle') throw new Error('浏览器正忙，请稍后重试。');
      update(id,'idle');
    }else applyConfig(await call('config/'+id,'DELETE'));
    modal.close();repaint();toast('已移除'+names[id]+'的连接');
  }catch(e){message('dialog-error',e.message);}
  finally{$('yes').disabled=false;}
};

const questions=()=>$('prompt').value.split(/\r?\n/).filter(q=>q.trim().length);
function count(){
  const n=questions().length;
  $('size').textContent=n+' / 10 题';$('size').classList.toggle('error',n>10);
  $('clear').hidden=$('prompt').value.length===0;
  $('example').disabled=running||n>=10;message('error');
}
$('prompt').oninput=count;
$('clear').onclick=()=>{$('prompt').value='';count();$('prompt').focus();};
$('example').onclick=()=>{
  const prompt=$('prompt');
  prompt.value+=(prompt.value&&!prompt.value.endsWith('\n')?'\n':'')+'最近一周，国内有哪些值得关注的人工智能行业新闻？';
  count();prompt.focus();
};

function resetResults(){
  clearTimeout(watchId);lastRun=null;running=false;
  localStorage.removeItem('lianwen.run');
  $('results').replaceChildren(initial);$('progress').textContent='';$('forget').hidden=true;
  message('pending');repaint();
}
$('forget').onclick=resetResults;
async function poll(id) {
  if(lastRun!==id)return;
  try {
    const run=await call('runs/'+id);
    if(lastRun!==id)return;
    running=run.status!=='completed';
    const verified=run.results.filter(r=>r.answer_status==='completed'&&r.search_status==='verified').length;
    $('progress').textContent=run.finished+' / '+run.total+' 完成 · '+verified+' 条联网已验证';
    $('forget').hidden=running;
    const paused=run.paused_platforms;
    if(paused.length) {
      message('pending',paused.map(p=>names[p]).join('、')+' 需要重新登录。请在上方平台卡片完成登录，系统将自动继续未发送的问题。');
      for (const p of paused) if(p!==current) update(p,'login');
    }else message('pending');
    for(const result of run.results) {
      if(result.error==='login_after_send') update(result.platform,'login');
    }
    showResults(run);
    repaint();
    if(running)watchId=setTimeout(()=>poll(id),1600);
  }catch(e){
    if(e.status===404) {resetResults();message('error',e.message);return;}
    message('pending','暂时无法查询，将自动重试。不会再次发送问题。');
    watchId=setTimeout(()=>poll(id),4000);
  }
}
$('run').onclick=async()=>{
  const list=questions(),platforms=ids.filter(id=>selected.has(id)&&ready(id));
  if(!platforms.length)return message('error','请先登录网页账号或配置 DeepSeek API，再选择至少一个平台。');
  if(!list.length||list.length>10){message('error','请输入 1 至 10 道问题，每行一道。');$('prompt').focus();return;}
  running=true;repaint();message('error');$('forget').hidden=true;
  try {
    const run=await call('runs','POST',{questions:list,platforms});
    lastRun=run.run_id;
    localStorage.setItem('lianwen.run',lastRun);
    $('results').replaceChildren();
    $('progress').textContent='0 / '+run.total+' 完成';
    message('pending','问题已提交，正在等待平台回答。');
    poll(lastRun);
  } catch(e) {
    running=false;message('error',e.message);repaint();void refresh();
  }
};
repaint();count();
await refresh();
lastRun=localStorage.getItem('lianwen.run');
if(lastRun){running=true;repaint();void poll(lastRun);}
