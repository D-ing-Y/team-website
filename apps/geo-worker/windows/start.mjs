import { spawn } from 'node:child_process';
import { adapters, startChrome } from '../browser/chrome.mjs';

if (process.platform !== 'win32' || Number(process.versions.node.split('.')[0]) < 24 ||
    process.env.SSH_CONNECTION || process.env.SESSIONNAME?.toLowerCase() === 'services')
  throw Error('请使用 Windows 桌面的 Node.js 24 启动采集端。');
const enabled = new Set((process.env.GEO_WINDOWS_PLATFORMS || 'qwen,doubao,yuanbao,kimi,wenxin').split(',').map(p => p.trim()));
if ([...enabled].some(p => p !== 'qwen' && !Object.hasOwn(adapters,p))) throw Error('未知的采集平台。');

const servers = [];
for (const platform of enabled) {
  if (platform === 'qwen') continue;
  try {
    const server = await startChrome(platform,true);
    servers.push(server);
    console.info(platform, '本机采集服务已启动');
  } catch (e) {
    console.error(platform, e.code === 'EADDRINUSE' ? '服务已经运行或端口已被占用' : '启动失败，请检查 Chrome、专用目录和凭证');
    process.exitCode = 1;
  }
}
if (enabled.has('qwen')) {
  const child = spawn(process.execPath, ['quark/start.mjs'], {stdio:'inherit'});
  child.on('exit', code => {
    console.info('千问服务已退出。');
    if (code) process.exitCode = 1;
  });
}
if (servers.length) console.info('请保留本窗口，管理验证请在各平台原标签操作。任务结束后按 Ctrl+C 退出。');
