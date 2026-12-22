import type { Locator, Page } from 'playwright';
import { doubao } from '../../../packages/shared/web/selectors.js';
import { verificationWidget } from '../../../packages/shared/web/verification.js';
import type { WebTurn } from '../../../packages/shared/web/conversation.js';

// A JSHandle belongs to one document. Reloading, replacing the tab or restarting
// the worker cannot transfer this permission to read an as-yet unbound answer.
function observeEditor(editor: Locator, question: string) {
  return editor.evaluateHandle((node, { ui, question, verificationWidget }) => {
    const box = node as HTMLElement;
    const editor = {
      text() { return box instanceof HTMLTextAreaElement ? box.value : box.innerText; },
      rich() { return !!box.querySelector('img,video,audio,[contenteditable=false]'); },
      path() { return location.pathname.replace(/\/+$/, ''); },
      owned() {
        return !switched && !changed && inserted && box.isConnected && !this.rich() && this.text() === question;
      },
      invalidate() { switched = true; },
    };
    if (document.activeElement !== box || editor.text().trim() || editor.rich()) throw Error('Draft');
    const start = editor.path();
    const old = new Set(Array.from(document.links, link => URL.parse(link.href, location.href)?.pathname.replace(/\/+$/, '')));
    const visible = {
      rows(css: string) {
        const nodes = Array.from(document.querySelectorAll<HTMLElement>(css)).filter(el =>
          el.checkVisibility({checkVisibilityCSS:true}) && el.getClientRects().length);
        return nodes.filter(n => !nodes.some(parent => parent !== n && parent.contains(n)));
      },
    };
    let answerId: string | undefined;
    const events = new AbortController();
    const opts = { capture: true, signal: events.signal };
    let inserted = false, changed = false, switched = false, dispatching = false, clicks = 0;
    const allowed = [ui.login, verificationWidget, '[role="dialog"]', '[aria-modal=true]', ui.assistant, ui.panel].join(', ');
    box.addEventListener('input', () => {
      if (inserted || editor.text() !== question) changed = true;
      inserted = true;
    }, opts);
    window.addEventListener('popstate', editor.invalidate, opts);
    window.addEventListener('pagehide', editor.invalidate, opts);
    document.addEventListener('keydown', event => {
      if (event.key === 'Enter' && box.contains(event.target as Node)) editor.invalidate();
    }, opts);
    window.addEventListener('click', event => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(ui.send)) {
        // A manual send or edit may win the race after the trial click.
        // Block only a conflicting click during our own dispatch window.
        if (!dispatching || clicks || !editor.owned() || editor.path() !== start ||
            visible.rows(ui.user).length || visible.rows(ui.assistant).length) {
          editor.invalidate();
          if (dispatching) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        } else clicks++;
      } else if (target.closest('a[href*="/chat/"], ' + ui.newChat) || (clicks && !target.closest(allowed))) {
        // Keep watching through handoff and answer extraction. A history
        // item can be a div using pushState, with no anchor or popstate.
        editor.invalidate();
      }
    }, opts);
    return {
      arm() {
        dispatching = editor.owned() && editor.path() === start;
        return dispatching;
      },
      disarm() { dispatching = false; },
      current(complete: boolean) {
        if (switched || clicks !== 1 || (editor.path() !== start && old.has(editor.path()))) return false;
        const prompts = visible.rows(ui.user), answers = visible.rows(ui.assistant);
        if (prompts.length > 1 || answers.length > 1) return false;
        const prompt = prompts[0], answer = answers[0];
        if (prompt) {
          const original = prompt.querySelector<HTMLElement>(ui.prompt) ?? prompt;
          if (original.innerText.trim() !== question.trim()) return false;
        }
        if (answer) {
          const id = answer.closest('[data-message-id]')?.getAttribute('data-message-id');
          if (id && !/^(local|temp(?:orary)?|new|draft|pending)(?:[-_].*)?$/i.test(id)) {
            if (answerId && answerId !== id) return false;
            answerId = id;
          } else if (answerId && complete) return false;
        }
        return !complete || !!(prompt && answer && (prompt.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING));
      },
      cleanup(sent: boolean) {
        // Check and delete in the same browser task. Never send Enter or select
        // the entire document. An edit, even back to identical text, revokes ownership.
        if (switched || (editor.path() !== start && old.has(editor.path())) ||
            (!sent && (clicks || editor.path() !== start))) return false;
        if (!editor.owned()) return sent || (!inserted && box.isConnected && !editor.text().trim());
        if (box instanceof HTMLTextAreaElement) {
          box.setRangeText('', 0, box.value.length, 'start');
          box.dispatchEvent(new InputEvent('input', { bubbles:true, inputType:'deleteContentBackward' }));
        } else {
          box.focus();
          if (!editor.owned() || document.activeElement !== box) return false;
          const selection = window.getSelection();
          selection?.selectAllChildren(box);
          document.execCommand('delete');
        }
        return !editor.text().trim();
      },
      close() { events.abort(); },
    };
  }, { ui: doubao, question, verificationWidget }, { timeout: 3000 });
}

export class DoubaoAttempt {
  private guard?: Awaited<ReturnType<typeof observeEditor>>;
  turn?: WebTurn;

  constructor(readonly page: Page) {}

  async watch(editor: Locator, question: string) {
    this.guard = await observeEditor(editor, question);
  }

  async arm() {
    return !!await this.guard?.evaluate(g => g.arm());
  }

  async disarm() {
    await this.guard?.evaluate(g => g.disarm()).catch(() => {});
  }

  async current(complete = false) {
    return !!await this.guard?.evaluate((g, complete) => g.current(complete), complete).catch(() => false);
  }

  async cleanup(sent: boolean) {
    if (!this.guard) return true;
    return this.guard.evaluate((g, sent) => g.cleanup(sent), sent).catch(() => false);
  }

  async close() {
    await this.guard?.evaluate(g => g.close()).catch(() => {});
    await this.guard?.dispose().catch(() => {});
    this.guard = undefined;
  }
}
