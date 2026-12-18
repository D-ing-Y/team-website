import { $, element, button, call, ids, names, message, toast } from './common.js';
import { table, platform } from './reporting.js';
import { reasons } from './results.js';

const web = ids.filter(p=>p!=='deepseek');
const dialog = $('device-editor');
const target = $('target');
const stamp = time => time ? new Date(time).toLocaleString('zh-CN',{hour12:false}) : '—';
const busy = node => node.platforms.filter(p=>p.busy).length;
const usable = node => node.online && node.enabled && !node.paused;
const labels = {login:'待登录',manual:'本机接管',verification:'待验证',capacity:'限额',loading:'检查中',offline:'异常',interrupted:'中断'};
let items=[], editing;

export function counts(id){
  const list=items.flatMap(n=>n.platforms.filter(p=>p.platform===id));
  return {ready:list.filter(p=>p.ready).length,idle:list.filter(p=>p.idle).length,
    busy:list.filter(p=>p.busy).length,failed:list.filter(p=>!p.ready&&!p.busy&&p.state!=='ready').length};
}
export function canTest(id){
  if(!target.value)return counts(id).ready>0;
  return items.some(n=>n.id===target.value && n.platforms.some(p=>p.platform===id&&p.ready));
}
function badge(text,tone=''){return element('span','state '+tone,text);}
function row(node) {
  const actions=element('div','actions');
  const test=button('测试','',()=>{
    target.value=node.id;
    target.dispatchEvent(new Event('change'));
    location.hash='test';
  });
  test.disabled=!usable(node);
  actions.append(test,button('详情与配置','',()=>edit(node)));
  const status=!node.enabled?badge('已禁用'):!node.online?badge('离线'):node.paused?badge('维护','wait'):badge('在线','ok');
  const name=element('div','customer',node.name);
  name.append(element('small','code',node.version?'v'+node.version:node.id.slice(0,8)));
  return [name,status,busy(node)+' / '+node.capacity,...web.map(id=>{
    const p=node.platforms.find(p=>p.platform===id);
    if(p?.busy)return badge('执行中','live');
    if(node.disabled.includes(id))return '禁用';
    if(!p)return '—';
    if(!usable(node))return '暂停';
    return p.idle?badge('空闲','ok'):p.ready?'满载':badge(labels[p.state]||'待检查','wait');
  }),actions];
}
export function showFleet(data) {
  items=data.items;
  const sel=target.value;
  const opts=items.map(n=>{
    const option=new Option(n.name+' · '+n.id.slice(0,8),n.id);
    option.disabled=!usable(n);
    return option;
  });
  if(sel&&!items.some(n=>n.id===sel))opts.push(new Option('指定设备不可用',sel));
  target.replaceChildren(new Option('自动调度',''),...opts);
  target.value=sel;
  $('online').textContent=items.filter(n=>n.online).length+' / '+items.length+' 在线';
  $('devices').replaceChildren(table(['采集机','状态','并发',...web.map(p=>names[p]),'操作'],items.map(row),'请先登记一台采集机'));
  $('resources').replaceChildren(table(['平台','可用设备','空闲','执行中','异常'],web.map(id=>{
    const c=counts(id);
    return [platform(id),c.ready,c.idle,c.busy,c.failed];
  })));
  $('attempts').replaceChildren(table(['时间 / 任务','设备','平台','操作','结果','耗时'],data.attempts.map(a=>{
    const info=element('div','reference',stamp(a.startedAt));
    info.append(element('small','code',(a.internal?'测试':'客户')+' · '+a.runId.slice(0,8)+' · 第 '+(a.questionIndex+1)+' 题'));
    const result=!a.endedAt?badge('执行中','live'):a.outcome==='verified'?badge('联网有效','ok'):
      element('span','failure',reasons[a.reason]||a.reason||(a.outcome==='unverified'?'联网未验证':'采集失败'));
    return [info,a.device,platform(a.platform),a.resumed?'续读':'提问',result,
      a.endedAt?((Date.parse(a.endedAt)-Date.parse(a.startedAt))/1000).toFixed(1)+' 秒':'—'];
  }),'暂无执行记录'));
  const devices=new Map(items.map(n=>[n.id,n.name]));
  $('stats').replaceChildren(table(['采集机','平台','执行次数','联网有效','有效率','平均耗时'],data.today.map(r=>[
    devices.get(r.deviceId),platform(r.platform),r.attempts,r.valid,(100*r.valid/r.attempts).toFixed(1)+'%',r.seconds+' 秒'
  ]),'今日暂无采集记录'));
}
function edit(node) {
  editing=node;
  $('device-title').textContent=node?'设备详情与调度配置':'登记采集设备';
  $('device-meta').textContent=node?node.id+'　最近心跳 '+stamp(node.lastSeen)+'　连接时间 '+stamp(node.connectedAt):
    '只登记受信任设备的 SHA-256 摘要。请勿粘贴设备密钥。';
  $('device-name').value=node?.name||'';
  $('enrollment').hidden=$('digest').disabled=!!node;
  $('digest').value='';
  $('policy').hidden=!node;
  $('priority').value=node?.priority??5;
  $('max-jobs').value=node?.capacity??2;
  $('device-mode').value=!node?.enabled?'disabled':node.paused?'paused':'active';
  $('allowed').replaceChildren(...web.map(id=>{
    const label=element('label','',names[id]);
    const box=element('input');
    box.type='checkbox';
    box.value=id;
    box.checked=!node?.disabled.includes(id);
    label.prepend(box);
    return label;
  }));
  message('device-error');
  dialog.showModal();
}
$('enroll').onclick=()=>edit(null);
$('cancel-device').onclick=()=>dialog.close();
$('device-form').onsubmit=async e=>{
  e.preventDefault();
  const name=$('device-name').value.trim(), mode=$('device-mode').value;
  $('save-device').disabled=true;
  try{
    if(editing)await call('devices/'+editing.id,'PUT',{name,enabled:mode!=='disabled',paused:mode==='paused',
      capacity:Number($('max-jobs').value),priority:Number($('priority').value),
      disabled:[...$('allowed').querySelectorAll('input:not(:checked)')].map(el=>el.value)});
    else await call('devices','POST',{name,digest:$('digest').value.trim().toLowerCase()});
    dialog.close();
    toast('设备配置已保存');
  }catch(error){message('device-error',error.message);}
  finally{$('save-device').disabled=false;}
};
