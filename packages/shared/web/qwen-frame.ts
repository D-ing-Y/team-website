import type { BrowserContext, Frame, Page, Request } from 'playwright';
import { embeddedVerification, qwenFrameChecks } from './verification.js';

type Failure = 'verification_blocked' | 'verification_network' | 'verification_unavailable';
const failures = new WeakMap<Frame, Failure>();
const blankSince = new WeakMap<Frame, number>();

export function frameOf(request: Request) {
  try { return request.frame(); } catch { return null; }
}

export function blockedFrame(frame: Frame) {
  failures.set(frame, 'verification_blocked');
}

// Observe only document loading outcomes. Never retain the verification URL,
// which can contain a short-lived signature, or read the challenge contents.
export function observeQwenFrames(context: BrowserContext) {
  context.on('requestfailed', request => {
    if (!request.isNavigationRequest()) return;
    const frame = frameOf(request);
    if (frame?.parentFrame() && !failures.has(frame) && request.failure()?.errorText !== 'net::ERR_ABORTED') {
      failures.set(frame, 'verification_network');
    }
  });
  context.on('response', response => {
    const request = response.request();
    if (!request.isNavigationRequest()) return;
    const frame = frameOf(request);
    if (!frame?.parentFrame()) return;
    const url = URL.parse(request.url());
    if (url && embeddedVerification('qwen', url)) {
      console.info('qwen_verification_document', response.status());
    }
    if (response.status() >= 400) failures.set(frame, 'verification_unavailable');
    else if (response.ok()) failures.delete(frame);
  });
}

async function isVerificationFrame(frame: Frame) {
  const owner = await frame.frameElement();
  try {
    return await owner.evaluate((el, checks) => {
      if (!(el instanceof HTMLIFrameElement) || el.closest(checks.ignore) || !el.src ||
        !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || box.bottom <= 0 || box.right <= 0 || box.top >= innerHeight || box.left >= innerWidth) return false;
      const src = URL.parse(el.src);
      return !!src && (checks.hosts.includes(src.hostname) || checks.path.test(src.pathname) ||
        checks.hint.test(el.src + ' ' + el.title) || !!el.closest(checks.widget));
    }, qwenFrameChecks);
  } finally { await owner.dispose(); }
}

// Check a nested verification frame before its containing login frame.
async function activeFrames(page: Page) {
  const frames: Frame[] = [];
  for (const frame of page.frames().reverse()) {
    if (frame.parentFrame() && await isVerificationFrame(frame).catch(() => false)) frames.push(frame);
  }
  return frames;
}

export async function qwenFrameError(page: Page, allowed: (url: string) => boolean) {
  for (const frame of await activeFrames(page)) {
    const issue = failures.get(frame);
    if (issue) return issue;
    const url = frame.url();
    if (url.startsWith('chrome-error:')) return 'verification_unavailable';
    if (!url || url === 'about:blank') {
      if (!blankSince.has(frame)) blankSince.set(frame, Date.now());
      return Date.now() - blankSince.get(frame)! < 10_000 ? 'verification_loading' : 'verification_unavailable';
    }
    if (!allowed(url)) return 'verification_blocked';
    blankSince.delete(frame);
  }
}

// Only an explicit administrator refresh reaches here. Reload the existing
// embedded document in place, keeping the provider tab and question untouched.
export async function refreshQwenFrame(page: Page, allowed: (url: string) => boolean) {
  const frames = await activeFrames(page);
  const frame = frames.find(f => failures.has(f) || f.url().startsWith('chrome-error:')) ?? frames[0];
  if (!frame) return false;
  const owner = await frame.frameElement();
  try {
    const src = await owner.getAttribute('src');
    // Resolve relative source URLs in the parent document. The web client
    // cannot pass an address to this operation.
    const target = src && URL.parse(src, frame.parentFrame()?.url());
    if (!target || !allowed(target.href)) {
      blockedFrame(frame);
      return true;
    }
    failures.delete(frame);
    blankSince.delete(frame);
    await owner.evaluate(el => {
      if (el instanceof HTMLIFrameElement) el.src = el.src;
    });
    return true;
  } finally { await owner.dispose(); }
}
