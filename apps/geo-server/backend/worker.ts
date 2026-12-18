import { chromium } from 'playwright';
import { BrowserSession, ProfileSessions } from './browser.js';
import { required, timeoutMs } from '../../../packages/shared/config.js';
import { serveDisplay } from './display.js';
import { failure, webPlatformSchema } from '../../../packages/contracts/types.js';
import { createWorker } from './worker-http.js';

const platform = webPlatformSchema.parse(required('WEB_PLATFORM'));
const token = required('WORKER_TOKEN');
const timeout = timeoutMs();
// The browser does not need any application secrets.
const env = Object.fromEntries(['HOME', 'PATH', 'LANG', 'DISPLAY', 'TMPDIR', 'XAUTHORITY']
  .flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []));
const root = required('PROFILE_DIR');
const managed = process.env.GEO_MANAGED === 'true';
const launch = (directory: string) => chromium.launchPersistentContext(directory, {
  headless: false, env, serviceWorkers: directory === root ? 'allow' : 'block', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
  viewport: managed ? null : { width: 1360, height: 840 },
  args: managed ? ['--window-size=1440,1000','--window-position=0,0','--kiosk'] : undefined, acceptDownloads: false,
  handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
});
const profiles = new ProfileSessions(platform, root, launch, timeout, managed ? 720_000 : undefined, managed);
if (managed) {
  // Exactly one managed profile owns this X display. Don't launch the legacy default account.
  const app = await createWorker(token, {
    platform, ready: async () => false, ask: async () => failure('profile_required'),
  }, profiles);
  serveDisplay(app.getHttpServer(),token,profiles);
  app.enableShutdownHooks();
  await app.listen(3100, '0.0.0.0');
} else {
  const context = await launch(root);
  const session = new BrowserSession(platform, context, timeout);
  const app = await createWorker(token, session, profiles);
  app.enableShutdownHooks();
  await session.start();
  await app.listen(3100, '0.0.0.0');
  context.on('close', () => {
    // Unexpected Chromium exit must not leave a permanently unusable healthy worker.
    if (!session.shuttingDown) void app.close().finally(() => process.exit(1));
  });
}
