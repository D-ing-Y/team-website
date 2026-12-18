// One visible desktop process. No auto-start, service, port forwarding or remote command execution.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readConfig } from '../connection/link.mjs';

export function launch(root, config) {
  if (process.platform !== 'win32' || process.env.SSH_CONNECTION ||
      process.env.SESSIONNAME?.toLowerCase() === 'services') throw Error('请在 Windows 交互桌面启动。');
  const env = { ...process.env, GEO_WINDOWS_ROOT:root, TEMP:join(root,'temp'), TMP:join(root,'temp'),
    GEO_WINDOWS_PLATFORMS:config.platforms.join(',') };
  mkdirSync(env.TEMP, {recursive:true});
  const ca = join(root,'data','geo-public.crt');
  const children = new Set();
  let exiting = false;
  function end(code) {
    if (exiting) return;
    exiting = true;
    process.exitCode = code;
    for (const child of children) child.kill();
  }
  function start(entry, environment) {
    const child = spawn(process.execPath, [entry], {
      cwd:join(root,'worker'), env:environment, stdio:'inherit',
    });
    children.add(child);
    child.once('error',()=>end(1));
    child.once('exit',code=>{
      children.delete(child);
      if (!exiting) {
        console.error('采集服务或连接程序退出。请核对浏览器安装和端口，再重新启动。');
        end(code || 1);
      }
    });
  }
  console.log('联问 GEO 采集端  |  平台',env.GEO_WINDOWS_PLATFORMS);
  console.log('设备登记摘要',createHash('sha256').update(config.token).digest('hex'));
  console.log('请保持本窗口打开。请在平台原窗口登录和处理验证。Ctrl+C 停止。');
  process.once('SIGINT',()=>end(0));
  process.once('SIGTERM',()=>end(0));
  start('windows/start.mjs',env);
  start('connection/link.mjs',existsSync(ca) ? {...env,NODE_EXTRA_CA_CERTS:ca} : env);
}

if (import.meta.main) {
  const root = resolve(fileURLToPath(new URL('../../',import.meta.url)));
  process.env.GEO_WINDOWS_ROOT = root;
  try {
    if (existsSync(join(root,'.installing'))) throw Error('unfinished install');
    const config = readConfig();
    if (process.argv.length === 2) launch(root,config);
    else if (process.argv.length === 3 && process.argv[2] === '--check') {
      await Promise.all([import('../browser/chrome.mjs'),import('../dist/packages/shared/quark/server.js')]);
      console.log('GEO offline check OK',config.platforms.length);
    } else throw Error();
  } catch {
    console.error('启动失败。请检查 Windows 桌面、专用目录、运行环境与设备配置。');
    process.exitCode = 1;
  }
}
