import { setTimeout as delay } from 'node:timers/promises';
import type { BrowserContext, Frame, Page } from 'playwright';
import { z } from 'zod';
import { isReady, needsLogin } from './index.js';
import { embeddedVerification, hasVerification } from './verification.js';
import { blockedFrame, frameOf, observeQwenFrames, qwenFrameError, refreshQwenFrame } from './qwen-frame.js';
import { doubao, qwen, selectors } from './selectors.js';
import type { WebPlatform } from '../../contracts/types.js';

export const homes = {
  doubao: doubao.url,
  qwen: 'https://www.qianwen.com/',
  yuanbao: 'https://yuanbao.tencent.com/',
};
export const profileSchema = z.string().regex(/^[a-f0-9]{64}$/);
const pixels = z.number().finite().nonnegative().max(4096);
const point = { x: pixels, y: pixels };
const profile = profileSchema;
export const loginSchema = z.discriminatedUnion('action', [
  z.strictObject({ profile, action: z.enum(['start', 'frame', 'refresh', 'close', 'disconnect']) }),
  z.strictObject({ profile, action: z.literal('click'), ...point }),
  z.strictObject({ profile, action: z.literal('drag'), ...point, toX: pixels, toY: pixels }),
  z.strictObject({ profile, action: z.literal('scroll'), x: pixels.optional(), y: pixels.optional(),
    deltaY: z.number().min(-2000).max(2000) }),
  z.strictObject({ profile, action: z.literal('text'), text: z.string().min(1).max(128).regex(/^[^\p{Cc}]+$/u) }),
  z.strictObject({ profile, action: z.literal('key'), key: z.enum([
    'Enter', 'Backspace', 'Delete', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Space',
  ]) }),
]);
export type LoginAction = z.infer<typeof loginSchema>;
export type LoginResult = {
  state: 'idle' | 'ready' | 'loading' | 'login' | 'offline' | 'busy';
  image?: string; width?: number; height?: number; error?: string;
};

const authHosts = {
  doubao: new Set(['passport.doubao.com', 'passport.feishu.cn', 'accounts.feishu.cn', 'open.douyin.com']),
  qwen: new Set(['passport.qianwen.com', 'login.taobao.com', 'login.m.taobao.com', 'login.alipay.com',
    'passport.aliyun.com', 'account.aliyun.com', 'passport.alibaba.com', 'login.aliyun.com']),
  yuanbao: new Set(['open.weixin.qq.com', 'xui.ptlogin2.qq.com', 'ssl.ptlogin2.qq.com', 'graph.qq.com',
    't.captcha.qq.com', 'ssl.captcha.qq.com', 'ui.ptlogin2.qq.com']),
};

function permitted(platform: WebPlatform, address: string, embedded = false) {
  const url = URL.parse(address);
  return url?.protocol === 'https:' && !url.port && !url.username && !url.password
    && (url.origin === new URL(homes[platform]).origin || authHosts[platform].has(url.hostname)
      || (embedded && embeddedVerification(platform, url)));
}

const permittedQwenFrame = (address: string) => permitted('qwen', address, true);

export async function retryVerification(page: Page) {
  return permitted('qwen', page.url()) && refreshQwenFrame(page, permittedQwenFrame);
}

// Apply only to isolated site profiles. The caller cannot supply a target URL.
export async function restrictNavigation(platform: WebPlatform, context: BrowserContext) {
  if (platform === 'qwen') observeQwenFrames(context);
  await context.route('**/*', route => {
    const request = route.request();
    if (!request.isNavigationRequest() || permitted(platform, request.url())) return route.fallback();
    // Challenge-only origins are never allowed as the main tab. A nested
    // document must have a trusted chain all the way up to the provider.
    const frame = frameOf(request);
    let parent = frame?.parentFrame();
    if (!frame || !parent) return route.abort();
    let allowed = permitted(platform, request.url(), true);
    while (allowed && parent) {
      allowed = permitted(platform, parent.url(), !!parent.parentFrame());
      parent = parent.parentFrame();
    }
    if (platform === 'qwen') {
      if (!allowed) blockedFrame(frame);
      // No URLs, authentication fields, tokens or DOM content in diagnostics.
      const host = URL.parse(request.url())?.hostname;
      const provider = ['qianwen.com', 'aliyun.com', 'aliyuncs.com', 'alibaba.com', 'alicdn.com', 'tongyi.com', 'taobao.com']
        .find(name => host === name || host?.endsWith('.' + name)) ?? 'other';
      console.info('qwen_embedded_document', provider, allowed ? 'permitted' : 'blocked');
    }
    return allowed ? route.fallback() : route.abort();
  });
}

export async function loginState(platform: WebPlatform, page: Page): Promise<LoginResult['state']> {
  if (!permitted(platform, page.url()) || page.isClosed()) return 'offline';
  if (new URL(page.url()).origin !== new URL(homes[platform]).origin) return 'login';
  if (await isReady(platform, page)) return 'ready';
  return await needsLogin(platform, page) ? 'login' : 'loading';
}

export async function openLogin(platform: WebPlatform, page: Page) {
  if (await loginState(platform, page) !== 'login' ||
      new URL(page.url()).origin !== new URL(homes[platform]).origin) return;
  const dialog = page.locator(selectors[platform].login).filter({ visible: true }).first();
  if (await dialog.isVisible() || await hasVerification(platform, page)) return;
  // Only launch the provider's own sign-in UI. Verification is performed by the user.
  const trigger = page.getByText(/^(?:立即|微信)?登录$/);
  const login = (platform === 'doubao' ? page.locator(doubao.signIn).or(trigger) : trigger)
    .filter({ visible: true }).first();
  if (await login.isVisible()) await login.click({ timeout: 2500 });
}

async function allowedTarget(platform: WebPlatform, frame: Frame, point?: { x: number; y: number }): Promise<boolean> {
  if (!permitted(platform, frame.url(), !!frame.parentFrame())) return false;
  const target = await frame.evaluateHandle(p => p ? document.elementFromPoint(p.x, p.y) : document.activeElement, point);
  try {
    const element = target.asElement();
    if (!element) return false;
    const ui = selectors[platform];
    const safe = await element.evaluate((el, blocked) =>
      !el.closest(blocked) && !el.closest('a[href], input[type=file]'),
    [ui.editor, ui.send, ui.user, ui.assistant, ui.panel].join(', '));
    if (!safe) return false;
    const inner = await element.contentFrame();
    if (!inner) return true;
    if (!point) return allowedTarget(platform, inner);
    const local = await element.evaluate((node, pos) => {
      const el = node as HTMLElement;
      const rect = el.getBoundingClientRect();
      return {
        x: (pos.x - rect.left) * el.offsetWidth / rect.width - el.clientLeft,
        y: (pos.y - rect.top) * el.offsetHeight / rect.height - el.clientTop,
      };
    }, point);
    return allowedTarget(platform, inner, local);
  } finally {
    await target.dispose();
  }
}

async function input(platform: WebPlatform, page: Page, action: LoginAction) {
  const bounds = page.viewportSize();
  if (!bounds) return false;
  const point = 'x' in action && action.x !== undefined && action.y !== undefined
    ? { x: action.x, y: action.y } : undefined;
  if (point && (point.x >= bounds.width || point.y >= bounds.height)) return false;
  if (!await allowedTarget(platform, page.mainFrame(), point)) return false;
  if (await loginState(platform, page) !== 'login') return false;
  switch (action.action) {
    case 'key': await page.keyboard.press(action.key); break;
    case 'text': await page.keyboard.insertText(action.text); break;
    case 'click': await page.mouse.click(action.x, action.y); break;
    case 'scroll':
      if (point) await page.mouse.move(point.x, point.y);
      await page.mouse.wheel(0, action.deltaY);
      break;
    case 'drag':
      if (action.toX >= bounds.width || action.toY >= bounds.height) return false;
      await page.mouse.move(action.x, action.y);
      await page.mouse.down();
      try { await page.mouse.move(action.toX, action.toY, { steps: 12 }); }
      finally { await page.mouse.up(); }
      break;
  }
  return true;
}

// Never return a screenshot from an authenticated page, including transitions
// while Chromium is taking the screenshot.
export async function loginFrame(platform: WebPlatform, page: Page, action: LoginAction): Promise<LoginResult> {
  let state = await loginState(platform, page);
  if (state !== 'login') return { state };
  if (platform === 'qwen') {
    const error = await qwenFrameError(page, permittedQwenFrame);
    if (error) return { state, error };
  }
  // This download promotion is often inserted well after the sign-in dialog.
  // Do not dismiss a verification dialog or shift the target of a pending user click.
  if (platform === 'qwen' && new URL(page.url()).origin === new URL(homes.qwen).origin
      && ['start', 'refresh', 'frame'].includes(action.action)) {
    const close = page.locator(qwen.promotion).getByRole('button', { name: '关闭', exact: true }).first();
    if (await close.isVisible()) await close.click({ timeout: 1500 }).catch(() => {});
  }
  if (action.action === 'start' || action.action === 'refresh') {
    await openLogin(platform, page).catch(() => {});
    await delay(350);
  } else if (action.action !== 'frame') {
    if (!await input(platform, page, action)) return { state: await loginState(platform, page), error: 'input_blocked' };
    await delay(100);
  }
  state = await loginState(platform, page);
  const size = page.viewportSize();
  if (state !== 'login' || !size) return { state };
  if (platform === 'qwen' && action.action !== 'frame') {
    const error = await qwenFrameError(page, permittedQwenFrame);
    if (error) return { state, error };
  }
  const ui = selectors[platform];
  const hidden = [ui.user, ui.assistant, ui.editor, ui.send, ui.panel];
  if (platform === 'qwen') hidden.push('aside', 'nav', '[data-testid*="sidebar"]', '[data-testid*="left-panel"]');
  const jpeg = await page.screenshot({
    type: 'jpeg', quality: 85, scale: 'css', timeout: 5000,
    // Hide content in its own stacking layer. A screenshot mask over an editor
    // behind the modal could otherwise obscure the sign-in QR code.
    style: hidden.join(', ') + ' { visibility: hidden !important }',
  });
  state = await loginState(platform, page);
  if (state !== 'login') return { state };
  return { state, ...size, image: 'data:image/jpeg;base64,' + jpeg.toString('base64') };
}
