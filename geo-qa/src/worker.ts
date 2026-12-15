import { chromium } from 'playwright';
import { BrowserSession, ProfileSessions } from './browser.js';
import { required, timeoutMs } from './config.js';
import { webPlatformSchema } from './types.js';
import { createWorker } from './worker-http.js';

const platform = webPlatformSchema.parse(required('WEB_PLATFORM'));
const token = required('WORKER_TOKEN');
const timeout = timeoutMs();
// The browser does not need any application secrets.
const env = Object.fromEntries(['HOME', 'PATH', 'LANG', 'DISPLAY', 'TMPDIR', 'XAUTHORITY']
  .flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []));
const root = required('PROFILE_DIR');
const launch = (directory: string) => chromium.launchPersistentContext(directory, {
  headless: false, env, serviceWorkers: directory === root ? 'allow' : 'block', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
  viewport: { width: 1360, height: 840 }, acceptDownloads: false,
  handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
});
const context = await launch(root);
const profiles = new ProfileSessions(platform, root, launch, timeout);
const session = new BrowserSession(platform, context, timeout);
const app = await createWorker(token, session, profiles);
app.enableShutdownHooks();
await session.start();
await app.listen(3100, '0.0.0.0');
context.on('close', () => {
  // Unexpected Chromium exit must not leave a permanently unusable healthy worker.
  if (!session.shuttingDown) void app.close().finally(() => process.exit(1));
});
