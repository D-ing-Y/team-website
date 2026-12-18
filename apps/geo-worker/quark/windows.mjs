// Windows desktop only. The browser receives a separate, short-lived extension token.
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { win32 } from 'node:path';

const local = path => typeof path === 'string' && /^[a-z]:[\\/]/i.test(path);

export function windowsQuark(env, exists = existsSync, moduleDir = import.meta.dirname) {
  return windowsBrowser(env, 'Quark', exists, moduleDir);
}

export function windowsChrome(env, platform, exists = existsSync, moduleDir = import.meta.dirname) {
  if (!['doubao','yuanbao','kimi','wenxin'].includes(platform)) throw Error('无效的 Chrome 平台。');
  return windowsBrowser(env, 'Chrome-' + platform, exists, moduleDir);
}

function windowsBrowser(env, folder, exists, moduleDir) {
  if (!local(env.LOCALAPPDATA)) throw Error('缺少当前桌面用户的本地应用目录。');
  // Keep the data drive even when starting Node directly from the portable installation.
  const worker = win32.dirname(moduleDir);
  const parent = win32.dirname(worker);
  const portable = local(worker) && win32.basename(worker).toLowerCase()==='worker' &&
    exists(win32.join(parent,'node-runtime','node.exe'));
  const root = env.GEO_WINDOWS_ROOT || (portable ? parent : undefined);
  if (root && (!local(root) || win32.normalize(root)===win32.parse(root).root ||
      root.split(/[\\/]/).includes('..') || !exists(root)))
    throw Error('GEO_WINDOWS_ROOT 必须指向已准备好的本机专用目录，不能使用盘符根目录。');
  const base = root ? win32.join(root,'data') : win32.join(env.LOCALAPPDATA,'GEO');
  const roots = [root && win32.join(root,'apps'),root && win32.dirname(root),
    env.LOCALAPPDATA, win32.join(env.LOCALAPPDATA,'Programs'),
    env.ProgramW6432, env.ProgramFiles, env['ProgramFiles(x86)']].filter(local);
  const chrome = folder !== 'Quark';
  const candidates = chrome ? roots.map(root => win32.join(root, 'Google/Chrome/Application/chrome.exe'))
    : env.GEO_QUARK_EXE ? [env.GEO_QUARK_EXE] : roots.flatMap(folder =>
    ['Quark/Application', 'Quark', 'Quark/Browser/Application','Quark Browser/Application']
      .map(dir => win32.join(folder,dir,'quark.exe')));
  const app = candidates.find(file => local(file) &&
    win32.basename(file).toLowerCase() === (chrome ? 'chrome.exe' : 'quark.exe') && exists(file));
  if (!app && chrome) throw Error('找不到本机安装的 Chrome。');
  if (!app) throw Error('找不到夸克，请将 GEO_QUARK_EXE 指向本机官方 quark.exe 的完整路径。');
  const keys = ['SystemRoot','WINDIR','SystemDrive','USERPROFILE','LOCALAPPDATA','APPDATA',
    'HOMEDRIVE','HOMEPATH','TEMP','TMP','PATH','ProgramFiles','ProgramFiles(x86)','ProgramData',
    'ProgramW6432','USERNAME','USERDOMAIN','COMSPEC','PATHEXT'];
  const browserEnv = Object.fromEntries(keys.flatMap(k => env[k] ? [[k,env[k]]] : []));
  const temp=win32.join(base,'Temp');
  browserEnv.TEMP=temp;
  browserEnv.TMP=temp;
  return {app, base, profile:win32.join(base,folder),browserEnv};
}

export function prepareWindowsWorker({base, profile, app, browserEnv}) {
  // Only app-specific subdirectories of the private local profile. Never open
  // a personal profile, redirected directory or existing directory junction.
  for (const file of [win32.dirname(base),app]) {
    for (let entry=file; entry!==win32.dirname(entry); entry=win32.dirname(entry))
      if (lstatSync(entry).isSymbolicLink()) throw Error('检测到重定向路径，请使用本机安装目录。');
  }
  for (const path of [base,profile,browserEnv.TEMP]) {
    if (!existsSync(path)) mkdirSync(path);
    const stat=lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('浏览器专用目录必须为本地普通目录。');
  }
  const file=win32.join(base,'worker.key');
  return workerKey(file,()=>checkAccess({base,profile,app,browserEnv,file}));
}

// Create only an empty file until we have checked the actual inherited file ACL.
// Never rotate another launcher's key or follow a redirected credential file.
export function workerKey(file,checkAccess) {
  const fd=existsSync(file) ? undefined : openSync(file,'wx',0o600);
  try {
    const stat=lstatSync(file);
    if (!stat.isFile() || stat.nlink!==1 || (fd===undefined && stat.size!==64))
      throw Error('请检查采集端专用凭证文件 worker.key。');
    checkAccess();
    if (fd!==undefined) {
      const key=randomBytes(32).toString('hex');
      writeFileSync(fd,key);
      return key;
    }
    const key=readFileSync(file,'utf8');
    if (!/^[0-9a-f]{64}$/.test(key)) throw Error('采集端专用凭证文件格式错误。');
    return key;
  } finally {
    if (fd!==undefined) {
      closeSync(fd);
      if (lstatSync(file).size===0) unlinkSync(file);
    }
  }
}

function checkAccess({base,profile,app,browserEnv,file}) {
  // Use built-in read-only Windows queries. Keep script policy and existing ACLs intact.
  const powershell=win32.join(browserEnv.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const query = [
    "$ErrorActionPreference='Stop'",
    "[IO.DriveInfo]::new([IO.Path]::GetPathRoot($env:GEO_ROOT)).DriveFormat",
    "[Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
    "([IO.DriveInfo]::new([IO.Path]::GetPathRoot($env:GEO_BROWSER_EXE))).DriveType",
    "([IO.DriveInfo]::new([IO.Path]::GetPathRoot($env:GEO_ROOT))).DriveType",
    "Get-Acl -LiteralPath @($env:GEO_PARENT,$env:GEO_ROOT,$env:GEO_PROFILE,$env:TEMP,$env:GEO_KEY_FILE) | ForEach-Object { "+
      "$_.GetOwner([Security.Principal.SecurityIdentifier]).Value; "+
      "$_.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | "+
      "Where-Object { $_.AccessControlType -eq 'Allow' -and ($_.FileSystemRights -band 0xD0157) } | "+
      "ForEach-Object { $_.IdentityReference.Value } }"
  ].join('; ');
  const data=execFileSync(powershell,['-NoLogo','-NonInteractive','-NoProfile','-Command',query],{
    env:{...browserEnv,GEO_KEY_FILE:file,GEO_BROWSER_EXE:app,GEO_ROOT:base,GEO_PROFILE:profile,GEO_PARENT:win32.dirname(base)},
    windowsHide:true,stdio:['ignore','pipe','ignore'],encoding:'utf8',timeout:15000
  });
  const [format,account,appDrive,dataDrive,...accounts]=data.trim().split(/\r?\n/);
  const trusted=new Set([account,'S-1-5-18','S-1-5-32-544','S-1-3-0','S-1-3-4']);
  if (format!=='NTFS' || !account || appDrive!=='Fixed' || dataDrive!=='Fixed' ||
      accounts.length<5 || !accounts.every(s=>trusted.has(s)))
    throw Error('请检查本地专用目录、所在磁盘及访问权限。');
}

// No browser ever receives the worker credential. No Docker socket or LAN listener.
export async function nativeWorker(token, port=3101) {
  if (!token || token.trim().length<32) throw Error('本机采集进程需要独立的服务凭证。');
  const {createQuark}=await import('../dist/packages/shared/quark/server.js');
  const {envelope,QuarkBridge}=await import('../dist/packages/shared/quark/bridge.js');
  const app=await createQuark(token);
  try {
    await app.listen(port,'127.0.0.1');
    const bridge=app.get(QuarkBridge);
    return {
      base:await app.getUrl(),
      exchange(message) { return bridge.exchange(envelope.parse(message)); },
      close() { return app.close(); },
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}
