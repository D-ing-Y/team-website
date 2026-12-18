import { spawn } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { prepareWindowsWorker, windowsChrome } from '../quark/windows.mjs';
import { NativeSession, ports } from '../dist/apps/geo-worker/platforms/session.js';
import { createNative } from '../dist/apps/geo-worker/platforms/server.js';
import { classic } from '../dist/apps/geo-worker/platforms/classic.js';
import { kimi } from '../dist/apps/geo-worker/platforms/kimi.js';
import { wenxin } from '../dist/apps/geo-worker/platforms/wenxin.js';

export const adapters = { doubao:classic('doubao'), yuanbao:classic('yuanbao'), kimi, wenxin };

export function debugAddress(profile) {
  // Chrome picks a new loopback port and browser identifier each launch.
  // A stale port alone is not sufficient to reconnect to a browser.
  const file = join(profile, 'DevToolsActivePort');
  try {
    const info = lstatSync(file);
    if (!info.isFile() || info.nlink !== 1 || info.size > 256) return;
    const [port, path, extra] = readFileSync(file, 'utf8').trim().split(/\r?\n/);
    if (extra !== undefined || !/^\d{4,5}$/.test(port) || +port < 1024 || +port > 65535 ||
        !/^\/devtools\/browser\/[a-f0-9-]{36}$/i.test(path)) return;
    return 'ws://127.0.0.1:' + port + path;
  } catch { return; }
}

export function selectTab(pages, origin, previous) {
  const candidates = pages.filter(page => !page.isClosed() && URL.parse(page.url())?.origin === origin);
  if (previous) return candidates.includes(previous) ? previous : undefined;
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function chromePage(profile, url) {
  let browser, tab, connecting;
  const origin = new URL(url).origin;
  return async () => {
    if (!browser?.isConnected()) {
      const address = debugAddress(profile);
      if (!address) return;
      connecting ??= chromium.connectOverCDP(address, { timeout: 4000, noDefaults: true })
        .then(connection => { browser = connection; tab = undefined; })
        .finally(() => { connecting = undefined; });
      await connecting;
    }
    const page = selectTab(browser.contexts()[0].pages(), origin, tab);
    if (page) tab = page;
    return page;
  };
}

export async function startChrome(platform, launch = false) {
  if (process.platform !== 'win32' || !Object.hasOwn(adapters,platform)) throw Error('Invalid platform');
  const desktop = windowsChrome(process.env, platform);
  const key = prepareWindowsWorker(desktop);
  const { profile, app, browserEnv, base } = desktop;
  const adapter = adapters[platform];
  const session = new NativeSession(platform,adapter,chromePage(profile,adapter.url),base);
  const server = await createNative(key,session);
  try {
    await server.listen(ports[platform], '127.0.0.1');
    if (launch) {
      // Do not create another window on a repeated launch, including login screens.
      const address = debugAddress(profile);
      const running = address && await fetch('http://127.0.0.1:' + new URL(address).port + '/json/version',
        {redirect:'error',signal:AbortSignal.timeout(1500)}).then(res => res.json())
        .then(info => info.webSocketDebuggerUrl === address).catch(() => false);
      if (!running) {
        const child = spawn(app, ['--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
          '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', adapter.url],
        {env:browserEnv,stdio:'ignore',detached:true});
        await new Promise((resolve,reject) => { child.once('spawn',resolve); child.once('error',reject); });
        child.unref();
      }
    }
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
}
