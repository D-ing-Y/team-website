import type { Locator, Page } from 'playwright';
import type { WebPlatform } from '../../contracts/types.js';

// Each send has its own binding, shared only with read-only retries for that send.
export type WebTurn = {
  diagnostics?: Record<string, string | number | boolean | null>;
  isCurrent?: () => Promise<boolean>;
  onBound?: (path: string, message: string) => void;
  onAnswer?: (text: string) => void;
  qwen?: Locator;
  pause?: boolean;
  previousAddress?: string;
  address?: string;
  candidate?: string;
  sawDraft?: boolean;
  draftMessage?: string;
  matchedAt?: number;
};

const temporary = /^(?:local|temp(?:orary)?|new|draft|pending)(?:[-_].*)?$/i;
export function conversationPath(page: Page) {
  return URL.parse(page.url())?.pathname.replace(/\/+$/, '') ?? '';
}

function classify(platform: WebPlatform, path: string) {
  // Yuanbao can render both bubbles on the agent page before assigning a thread.
  if (platform === 'yuanbao' && /^\/chat\/[^/]+$/.test(path)) return 'draft';
  const route = /^\/(?:chat|c|conversation|t)\/(.+)$/.exec(path);
  if (!route) return 'landing';
  return route[1].split('/').some(part => temporary.test(part)) ? 'draft' : 'formal';
}

export function formalConversation(platform: WebPlatform, page: Page) {
  const path = conversationPath(page);
  return classify(platform, path) === 'formal' ? path : undefined;
}

// A pause may occur before the prompt has rendered. Record only a possible
// destination for the resume guard, never bind a draft or a login URL.
export function notePause(platform: WebPlatform, binding: WebTurn, page: Page) {
  const path = conversationPath(page);
  const kind = classify(platform, path);
  if (kind === 'formal') binding.candidate ??= path;
  if (kind === 'draft') binding.sawDraft = true;
  binding.matchedAt = undefined;
}

async function messageId(turn: Locator) {
  return turn.evaluateAll(([el]) => el?.closest('[data-message-id]')?.getAttribute('data-message-id') ?? '');
}

export async function observeConversation(platform: WebPlatform, binding: WebTurn, path: string, turn: Locator | null) {
  // Identical consecutive questions can make a restored thread look like a match.
  if (binding.previousAddress === path) return 'lost';
  if (binding.address) return binding.address === path ? 'ready' : 'lost';
  const kind = classify(platform, path);
  if (kind === 'draft') {
    binding.sawDraft = true;
    binding.qwen = undefined;
    binding.matchedAt = undefined;
    // A stable message ID can disprove continuity, but neither a placeholder
    // message nor its DOM node is ever required to survive the transition.
    if (platform === 'doubao' && turn && !binding.draftMessage) {
      const id = await messageId(turn);
      if (id && !temporary.test(id)) binding.draftMessage = id;
    }
    return 'waiting';
  }
  if (kind === 'landing') {
    // Even a complete-looking answer on the welcome page is provisional.
    binding.matchedAt = undefined;
    return 'waiting';
  }
  if (binding.candidate && binding.candidate !== path) return 'lost';
  if (!turn || !await turn.isVisible()) {
    binding.matchedAt = undefined;
    return 'waiting';
  }
  binding.candidate = path;
  binding.matchedAt ??= Date.now();
  if (Date.now() - binding.matchedAt < 200) return 'waiting';
  if (binding.draftMessage) {
    const id = await messageId(turn);
    if (id && !temporary.test(id) && id !== binding.draftMessage) return 'lost';
  }
  if (conversationPath(turn.page()) !== path) return 'waiting';
  binding.address = path;
  console.info('web_conversation_bound', platform, binding.sawDraft ? 'after_draft' : 'direct');
  return 'ready';
}
