// Only the parent WPF process owns these pipes. No local management listener.
import { fork } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { connect } from 'node:tls';
import { isIP } from 'node:net';
import { z } from 'zod';
import { ports, runLink } from '../connection/link.mjs';
import { preferences, safeRead, siteSchema } from './preferences.mjs';

const root=resolve(import.meta.dirname,'../..');
const attach=process.argv[2]==='--attach';
const desktop=!process.env.SSH_CONNECTION && process.env.SESSIONNAME?.toLowerCase()!=='services';
const base=join(root,'data');
if(process.platform!=='win32'||existsSync(join(root,'.installing')))throw Error('Installation required');
const settings=preferences(base);
const children=new Map(), probing=new Set(), jobs=new Set(), state=new Map();
let link, draining=false, closing=false, staged, testing=false;
const emit=(type,payload={})=>process.stdout.write(JSON.stringify({type,...payload})+'\n');
const note=(message,level='信息')=>emit('log',{message,level});
const warn=message=>note(message,'注意');
const sendConfig=()=>emit('config',settings.summary());
function status(platform,value,held=false) {
  if(state.get(platform)?.value===value && state.get(platform).held===held)return;
  state.set(platform,{value,held});emit('platform',{platform,value,held});
}
function startHost(p,focus=false){
  if(closing||!Object.hasOwn(ports,p))return;
  const current=children.get(p);
  if(current){
    if(focus && p==='qwen' && current.browserPid)emit('focus',{pid:current.browserPid});
    if(focus && p!=='qwen' && current.connected)current.send('focus',()=>{});
    return;
  }
  if((!desktop && !attach)||(attach && p==='qwen'))return status(p,'offline');
  const args=p==='qwen'?[]:[p,...(attach?['attach']:[])];
  const child=fork(p==='qwen'?'quark/start.mjs':'windows/host.mjs',args,{
    cwd:join(root,'worker'),windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],
  });
  children.set(p,child);status(p,'loading');
  child.on('message',m=>{
    if(m?.pid && Number.isInteger(m.pid)) child.browserPid=m.pid;
    if(m?.missing)warn('未找到专用标签。请在对应浏览器恢复平台原标签，或关闭该专用窗口后重新打开。');
    if(m?.started || m?.pid)void inspect(p);
    if(m?.started && focus && desktop && !attach && p!=='qwen' && child.connected)
      child.send('focus',()=>{});
  });
  const ended=()=>{
    if(children.get(p)!==child)return;
    children.delete(p);status(p,'offline');
    if(!closing)emit('hostExit',{platform:p});
  };
  child.once('exit',ended);child.once('error',ended);
}
function stopHost(platform){
  const child=children.get(platform);
  if(!child)return;
  children.delete(platform);
  if(child.connected)child.send('close',()=>{});
  setTimeout(()=>{if(child.exitCode===null)child.kill();},4000).unref();
  status(platform,'idle');
}
async function inspect(p,action) {
  const child=children.get(p);
  if(!child)return;
  if(probing.has(p)){
    if(action)warn('正在检查平台状态，请稍后再试。');
    return;
  }
  probing.add(p);
  try {
    const res=await fetch('http://127.0.0.1:'+ports[p]+(action?'/takeover':'/ready'),{
      headers:{Authorization:'Bearer '+settings.active().workerKey,'Content-Type':'application/json'},
      method:action?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(7500),
      body:action?JSON.stringify({profile:settings.summary().digest,action}):undefined});
    const result=await res.json();
    if(!res.ok||result.platform!==p||result.transport!==(p==='qwen'?'quark':'native'))throw Error();
    if(children.get(p)===child)status(p,result.reason||result.state,!!result.held);
  }catch{if(children.get(p)===child){
      if(action)warn('接管状态未确认，请刷新平台状态。');
      else status(p,'offline');
    }}
  finally{probing.delete(p);}
}
function transition(value){emit('connection',{value});}
function pause(){
  draining=true;
  if(jobs.size){transition('draining');return;}
  if(link){link.abort();link=null;}
  draining=false;transition('paused');
}
function start(){
  if(link||closing)return;
  const cfg=settings.active();
  for(const id of cfg.platforms)startHost(id);
  const controller=link=new AbortController();
  transition('connecting');
  runLink({...cfg,intervalMs:cfg.interval*1000,signal:controller.signal,
    accepting:()=>!draining&&!closing,
    onState:s=>{if(link===controller&&!draining)transition(s);},
    onTask:event=>{
      if(['running','waiting'].includes(event.phase)) jobs.add(event.id);
      else jobs.delete(event.id);
      emit('task',event);
      if(draining&&!jobs.size)pause();
    },
  }).catch(()=>{if(link===controller){link=null;transition('paused');warn('设备配置无效，请检查连接配置。');}});
}
function probe(candidate){
  if(testing)return;
  const u=new URL(candidate.url);
  const socket=connect({host:u.hostname,port:Number(u.port)||443,servername:isIP(u.hostname)?undefined:u.hostname,
    ca:candidate.ca||undefined,rejectUnauthorized:true});
  testing=true;
  function finish(ok){
    if(!testing)return;
    testing=false;socket.destroy();emit('tested',{ok});
  }
  socket.setTimeout(9000,()=>finish(false));
  socket.once('secureConnect',()=>finish(socket.authorized));
  socket.once('error',()=>finish(false));
}
function exit(){
  if(closing)return;
  closing=true;link?.abort();
  for(const host of children.keys())stopHost(host);
  clearInterval(timer);input.close();
  process.stdin.unref?.();
  setTimeout(()=>process.exit(0),4500).unref();
}
function command(msg){
  if(closing)return;
  const p=msg.platform;
  switch(msg.op){
    case 'exit':if(!jobs.size){emit('exiting');exit();}else emit('busy');break;
    case 'start':start();break;
    case 'pause':pause();break;
    case 'refresh':for(const key of children.keys())void inspect(key);break;
    case 'open':
      if(!Object.hasOwn(ports,p))return;
      if(state.get(p)?.value==='offline'&&children.has(p)&&!jobs.size&&p!=='qwen'){
        stopHost(p);setTimeout(()=>{if(!closing)startHost(p,true);},1000);return;
      }
      startHost(p,true);break;
    case 'takeover':
      if(jobs.size&&msg.action==='open')return warn('请等待当前任务结束后再手动接管。');
      if(!children.has(p)||!['open','close'].includes(msg.action))return;
      void inspect(p,msg.action);break;
    case 'site': {
      if(link||jobs.size)return warn('请先暂停接收任务。');
      const parsed=msg.path?siteSchema.parse(JSON.parse(safeRead(msg.path,16384))):settings.defaults;
      staged={url:parsed.url,ca:parsed.ca};
      emit('preview',{url:parsed.url,platforms:parsed.platforms,custom:!!parsed.ca});break;
    }
    case 'test': {
      const ca=staged?.url===msg.url?staged.ca:msg.url===settings.active().url?settings.active().ca:undefined;
      probe(siteSchema.parse({url:msg.url,platforms:settings.active().platforms,ca}));break;
    }
    case 'save':{
      if(link||jobs.size){emit('rejected');return warn('请先暂停接收任务，待在途任务完成后保存。');}
      if(staged&&msg.options.url!==staged.url)throw Error();
      const site=staged??(msg.options.url===settings.active().url?{}:{ca:''});
      const next=settings.save(msg.options,site);
      staged=undefined;
      for(const key of children.keys())if(!next.platforms.includes(key))stopHost(key);
      sendConfig();emit('saved');break;
    }
    case 'reset':staged=undefined;sendConfig();break;
    default:throw Error();
  }
}
const timer=setInterval(()=>{for(const key of children.keys())void inspect(key);},8500);
const input=createInterface({input:process.stdin,crlfDelay:Infinity});
input.on('line',line=>{
  try{
    if(line.length>8192)throw Error();
    command(z.object({op:z.string()}).passthrough().parse(JSON.parse(line.trim())));
  }catch{emit('rejected');warn('操作失败。请检查文件权限、站点证书、设备名称和 WSS 地址。');}
});
input.once('close',exit);
process.stdout.on('error',exit);
sendConfig();
transition('paused');
