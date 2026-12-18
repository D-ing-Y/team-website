// Local operator process. Mac uses Docker. Windows uses an in-process bridge.
// The browser has neither Docker access nor the API/worker credentials.
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, statSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { windowsQuark, prepareWindowsWorker, nativeWorker } from './windows.mjs';

const win = process.platform==='win32';
if (process.argv.length!==2) throw Error('请直接运行 node quark/start.mjs，无需额外参数。');
if (win && Number(process.versions.node.split('.')[0]) < 24) throw Error('需要 Node.js 24。');
if (win && (process.env.SSH_CONNECTION || process.env.SESSIONNAME?.toLowerCase()==='services'))
  throw Error('请在已登录的 Windows 图形桌面中启动夸克。');
const desktop = win ? windowsQuark(process.env) : undefined;
const app = desktop?.app ?? '/Applications/Quark.app/Contents/MacOS/Quark';
const root = fileURLToPath(new URL('../../geo-server/',import.meta.url));
const target = 'https://www.qianwen.com/quarkchat';
const project = process.env.GEO_QA_PROJECT || 'yqt-lianwen';
const profile = desktop?.profile ?? resolve(process.env.GEO_QUARK_PROFILE || join(homedir(),'Library/Application Support/GEO/Quark'));
if (!desktop) {
  if (process.platform!=='darwin' || !existsSync(app)) throw Error('请先在 Mac 安装夸克浏览器');
  process.umask(0o077);
  mkdirSync(profile,{recursive:true,mode:0o700});
  if (statSync(profile).mode & 0o077) throw Error('请使用仅当前用户可读写的专用浏览器目录');
}
const native = desktop ? await nativeWorker(prepareWindowsWorker(desktop)) : null;
let ext, watch;
const client=randomUUID();
const token=randomBytes(32).toString('hex');
let lastBeat=0, lastLog=0;
let firstTab, relay, browser, connected=false, stopping=false, lastStatus='', address;
const pending=[];
function log(event) {
  const message=event.kind==='poll' ? event.state : event.kind==='pause' ? event.reason : event.kind;
  if (message===lastStatus) return;
  if (event.kind==='poll' && message==='ready' && lastStatus && !['verification','login','loading'].includes(lastStatus)) return;
  lastStatus=message;
  console.info(new Date().toISOString(),message, event.kind==='result' ? {chars:event.text.length,links:event.links.length,total:event.total} : '');
}
const server=createServer(async(req,res)=>{
  function reply(data={ok:false},code=200) {
    res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify(data));
  }
  if (req.method!=='POST' || req.url!=='/exchange' || req.headers.host!==address ||
      req.headers['x-geo-token']!==token || (req.headers.origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin)))
    return reply(undefined,403);
  try {
    let raw='';
    req.setEncoding('utf8');
    for await (const chunk of req) {raw+=chunk;if(raw.length>650000) return reply(undefined,413)}
    const {document,event,tab}=JSON.parse(raw);
    if (!Number.isInteger(tab) || tab<0) return reply();
    // A background service worker can be suspended between polls. Pin the first
    // tab in the native process for the lifetime of this dedicated instance.
    if (firstTab!==undefined && tab!==firstTab) return reply();
    if (!connected || pending.length>8 || typeof document!=='string' || typeof event?.kind!=='string') return reply();
    if (firstTab===undefined && event.kind!=='poll') return reply();
    const result=native?.exchange({client,document,event});
    if (result && !result.ok) return reply(result);
    firstTab ??= tab;
    if (event.kind==='poll') {
      lastBeat=Date.now();
      if (lastBeat-lastLog>12000) {
        console.info('夸克心跳',event.state);
        if (desktop) {
          const heartbeat={seenAt:new Date(lastBeat).toISOString(),mode:'worker',state:event.state};
          try { writeFileSync(join(desktop.base,'heartbeat.json'),JSON.stringify(heartbeat)); }
          catch { console.warn('无法写入本机心跳状态。'); }
        }
        lastLog=lastBeat;
      }
    }
    if (native) {
      log(event);
      return reply(result);
    }
    pending.push(reply);
    relay.stdin.write(JSON.stringify({client,document,event})+'\n');
    log(event);
  } catch {reply(undefined,400)}
});
function stop(error) {
  if (stopping) return;
  stopping=true;
  if(win && process.connected)process.disconnect();
  const offline=win && Date.now()-lastBeat>30000;
  if (offline) console.error('退出时未检测到有效的夸克心跳。');
  process.exitCode=error || offline ? 1:0;
  clearInterval(watch);
  server.close();
  native?.close().catch(()=>{process.exitCode=1;});
  relay?.stdin.end();
  if (browser && browser.exitCode===null) browser.kill('SIGTERM');
}
function launch() {
  ext=mkdtempSync(join(desktop?.base ?? realpathSync(tmpdir()),'geo-quark-ext-'));
  writeFileSync(join(ext,'manifest.json'),JSON.stringify({
    manifest_version:3,name:'GEO 千问采集',version:'1.0.0',
    host_permissions:['http://127.0.0.1/*'],background:{service_worker:'worker.js'},
    content_scripts:[{matches:[target+'*'],js:['page.js']}],
  }));
  writeFileSync(join(ext,'worker.js'),`
    const endpoint='http://${address}/exchange', token='${token}';
  `+workerSource);
  copyFileSync(new URL('./page.js',import.meta.url),join(ext,'page.js'));
  browser=spawn(app,['--user-data-dir='+profile,'--no-first-run','--no-default-browser-check',
    '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding','--load-extension='+ext,target],{stdio:'ignore',env:desktop?.browserEnv ?? Object.fromEntries(
      ['HOME','PATH','LANG','USER','TMPDIR'].flatMap(k=>process.env[k]?[[k,process.env[k]]]:[]))});
  if (native && process.send) process.send({pid:browser.pid});
  browser.on('exit',code=>stop(win && (code!==0 || !lastBeat)));
  browser.on('error',()=>stop(true));
  console.info('已启动千问专用夸克，请保留窗口，验证时在原窗口操作。');
  if (native) {
    console.info('千问本机采集接口已就绪，等待扩展心跳。');
    watch=setInterval(()=>{
      if (Date.now()-lastBeat>30000)
        console.warn('未收到近期夸克扩展心跳，请检查扩展是否加载并保持千问原标签打开。');
    },30000);
  }
}
const workerSource=String.raw`
chrome.runtime.onMessage.addListener((event,sender,reply)=>{
  if (sender.id!==chrome.runtime.id || !sender.tab || !sender.documentId || sender.frameId!==0 ||
      !/^https:\/\/www\.qianwen\.com\/quarkchat(?:[/?#]|$)/.test(sender.url)) return;
  fetch(endpoint,{method:'POST',credentials:'omit',redirect:'error',
    headers:{'Content-Type':'application/json','X-Geo-Token':token},
    body:JSON.stringify({tab:sender.tab.id,document:sender.documentId,event}),signal:AbortSignal.timeout(7000)})
    .then(r=>r.json()).then(reply).catch(()=>reply({ok:false}));
  return true;
});`;
function connect() {
  if (stopping) return;
  const child=spawn('docker',['compose','-p',project,'-f','compose.yaml','-f','compose.integration.yaml',
    'exec','-T','qwen','node','packages/shared/quark/relay.js'],{cwd:root,stdio:['pipe','pipe','ignore']});
  relay=child;
  child.stdin.on('error',()=>child.kill());
  const lines=createInterface({input:child.stdout});
  lines.on('line',line=>{
    try {
      const data=JSON.parse(line);
      if (data.connected) {
        connected=true;
        if (!browser) launch();
      } else pending.shift()?.(data);
    } catch {child.kill();}
  });
  child.once('error',()=>stop(true));
  child.once('close',()=>{
    connected=false;
    for (const reply of pending.splice(0)) reply();
    if (!browser) {
      console.error('夸克采集服务未连接，请检查本机 Docker 和 QWEN_TRANSPORT 配置。');
      stop(true);
    } else if (!stopping) setTimeout(connect,3000);
  });
}
process.once('exit',()=>{
  if (!ext) return;
  for (const file of ['manifest.json','worker.js','page.js']) {
    try {unlinkSync(join(ext,file));} catch {}
  }
  try {rmdirSync(ext);} catch {}
});
if (win && process.send) {
  process.once('disconnect',()=>stop(false));
  process.on('message', msg=>{if(msg==='close') stop(false);});
}
process.once('SIGINT',()=>stop(false));
process.once('SIGTERM',()=>stop(false));
server.listen(0,'127.0.0.1',()=>{
  address='127.0.0.1:'+server.address().port;
  if (native) {connected=true;launch();}
  else connect();
});
