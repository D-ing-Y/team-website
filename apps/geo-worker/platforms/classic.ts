import { failure } from '../../../packages/contracts/types.js';
import { askWeb, needsLogin, readWebAnswer, type WebTurn } from '../../../packages/shared/web/index.js';
import { formalConversation } from '../../../packages/shared/web/conversation.js';
import { hasVerification } from '../../../packages/shared/web/verification.js';
import { selectors } from '../../../packages/shared/web/selectors.js';
import type { NativeAdapter, NativeOutcome } from './adapter.js';

export function classic(platform: 'doubao' | 'yuanbao'): NativeAdapter {
  const url = platform === 'doubao' ? selectors.doubao.url : 'https://yuanbao.tencent.com/';
  const origin = new URL(url).origin;
  return {
    url,
    async state(page) {
      if (await hasVerification(platform,page)) return 'verification';
      if (await needsLogin(platform,page)) return 'login';
      return await page.locator(selectors[platform].editor).filter({visible:true}).count() === 1 ? 'ready' : 'loading';
    },
    async ask(ctx): Promise<NativeOutcome> {
      const { page, question, signal, binding } = ctx;
      if ((ctx.mode && ctx.mode !== 'quick') || ctx.model) return failure('native_mode_unavailable');
      ctx.mode = 'quick';
      const diagnostics: NonNullable<NativeOutcome['diagnostics']> = { mode:'quick' };
      let bound = !!binding;
      const initial = formalConversation(platform, page);
      const hooks: WebTurn = {
        diagnostics,
        onBound(path, message) {
          const ordinal = path + '#1';
          ctx.bind(origin + path, binding?.turn === ordinal ? ordinal : message || ordinal);
          bound = true;
        },
        onAnswer: ctx.saveAnswer,
      };
      if (ctx.resume && !binding) return failure('native_unbound');
      const result = binding
        ? await readWebAnswer(platform,page,question,signal, { ...hooks, address:new URL(binding.url).pathname })
        : await askWeb(platform,page,question,signal,turn => {
            Object.assign(turn, hooks);
            ctx.beforeSend();
          });
      // A click acknowledgement or the first DOM read can fail after the prompt
      // landed. Only the original, unique prompt in a new thread permits a read.
      if (!bound && platform === 'doubao' &&
          ['login_after_send','send_uncertain','answer_interrupted'].includes(result.error ?? '')) {
        const path = formalConversation(platform, page);
        const prompts = page.locator(selectors.doubao.user).filter({visible:true});
        const matched = await prompts.evaluateAll((nodes, expected) => {
          const rows = nodes.filter(el => !nodes.some(other => other !== el && other.contains(el)));
          return rows.length === 1 && (rows[0] as HTMLElement).innerText.trim() === expected.trim();
        },question);
        if (matched && path && path !== initial && path === formalConversation(platform, page)) ctx.bind(origin + path,path + '#1');
      }
      const error = result.error ?? (result.search_status === 'unverified' && result.answer_status === 'completed'
        ? diagnostics.readFailed ? 'source_panel_unavailable' : diagnostics.declared ? 'search_no_sources' : 'search_not_observed'
        : null);
      return { ...result, error, diagnostics };
    },
  };
}
