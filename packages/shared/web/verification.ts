import type { Page } from 'playwright';
import type { WebPlatform } from '../../contracts/types.js';
import { selectors } from './selectors.js';

// A challenge may replace the SMS dialog entirely. Only embedded frames
// may use additional origins beyond the existing official login host list.
export const verificationHosts: Record<WebPlatform, readonly string[]> = {
  doubao: ['verify.zijieapi.com', 'verify.snssdk.com'],
  qwen: ['sec.qianwen.com', 'captcha.aliyun.com', 'captcha-open.aliyuncs.com'],
  yuanbao: ['t.captcha.qq.com', 'ssl.captcha.qq.com'],
};

// A Qwen service can also host its own verification document under a
// dedicated path. This never grants navigation to an arbitrary service page.
export const qwenVerificationPath = /\/(?:_____tmd_____\/punish|captcha|verify|challenge)(?:[/.]|$)/i;
export const qwenVerificationWidget = '[id*="baxia" i], [class*="baxia-dialog" i]';

export const verificationWidget = [
  '[id*="captcha" i]', '[class*="captcha" i]', '[data-testid*="captcha" i]',
  '[class*="verifycenter" i]', '[class*="verify-modal" i]', '[class*="verify-dialog" i]',
  '[class*="geetest_" i]', '[id="nc_1_wrapper"]', '[id="nc_1_n1z"]',
  '[aria-label*="安全验证"]', '[aria-label*="图形验证"]', 'input[placeholder*="图形验证码"]',
].join(', ');

export function embeddedVerification(platform: WebPlatform, url: URL) {
  return verificationHosts[platform].includes(url.hostname) ||
    (platform === 'qwen' && url.hostname.endsWith('.qianwen.com') && qwenVerificationPath.test(url.pathname));
}

const frameHint = /captcha|verifycenter|\/(?:verify|challenge)(?:[/?# ]|$)|图形验证|安全验证|滑块验证/i;
export const qwenFrameChecks = {
  hosts: verificationHosts.qwen, path: qwenVerificationPath, hint: frameHint,
  widget: verificationWidget + ', ' + qwenVerificationWidget,
  ignore: [selectors.qwen.editor, selectors.qwen.user, selectors.qwen.assistant, selectors.qwen.panel].join(', '),
};

export async function hasVerification(platform: WebPlatform, page: Page): Promise<boolean> {
  const ui = selectors[platform];
  return page.evaluate(({ hosts, widget, ignore, path, hint }) => {
    const dialogs = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], [class*="modal" i], [class*="popup" i]';
    for (const el of document.querySelectorAll([widget, 'iframe', dialogs].join(', '))) {
      // Keep prompts in questions, answers and the composer out of login state.
      if (el.closest(ignore) || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || box.right <= 0 || box.bottom <= 0 || box.top >= innerHeight || box.left >= innerWidth) continue;
      if (el.matches(widget)) return true;
      if (el instanceof HTMLIFrameElement) {
        const origin = URL.parse(el.src);
        if (hosts.includes(origin?.hostname ?? '') ||
            (path && origin && path.test(origin.pathname)) || hint.test(el.src + ' ' + el.title)) return true;
      } else if (!el.querySelector(ignore) && /图形验证|安全验证|人机验证|滑块验证|拖动.{0,10}滑块|请.{0,5}依次点击/.test((el as HTMLElement).innerText)) {
        return true;
      }
    }
    return false;
  }, platform === 'qwen' ? qwenFrameChecks :
    { hosts: verificationHosts[platform], widget: verificationWidget, hint: frameHint, path: null, ignore: [ui.editor, ui.user, ui.assistant].join(', ') });
}
