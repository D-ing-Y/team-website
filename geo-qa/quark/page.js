// Isolated extension world, top frame only. The page never receives bridge credentials.
(() => {
  if (window !== window.top || !/^\/quarkchat(?:\/|$)/.test(location.pathname)) return;

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = (selector, root = document) => [...root.querySelectorAll(selector)].filter(node =>
    node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden' &&
    !node.closest('[aria-hidden=true],[hidden]'));
  const label = node => (node.innerText || node.getAttribute('aria-label') || node.title || '').trim();
  const plain = value => value.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const user = '[data-chat-question-wrap]', answer = '[data-chat-answers-wrap]';
  const editor = '[data-slate-editor=true][contenteditable=true]';
  const cards = '[data-c=refer_panel][data-d=card]';
  const reference = '[id^="reference-link-anchor-"]';
  const generating = '.answer-receiving-card,.qk-md-printing-text,[aria-label=停止生成],[aria-label=停止回答],[aria-label=停止输出]';
  const landing = () => /^\/quarkchat\/?$/.test(location.pathname);
  const formal = () => /^\/quarkchat\/(?!(?:draft|new|temp|local)(?:[-_/]|$))[^/]+\/?$/i.test(location.pathname);
  const outside = node => !node.closest([user, answer, editor, cards].join(','));
  const dialogs = '[role=dialog],[role=alertdialog],[aria-modal=true]';
  const security = [
    'iframe[src*="captcha"]','iframe[src*="verify"]','iframe[src*="punish"]','iframe[src*="baxia"]',
    'iframe[src*="sec.qianwen.com"]','[id*="baxia" i]','[class*="baxia-dialog" i]','[id*="captcha" i]',
    '[class*="captcha" i]','[id=nc_1_wrapper]','[aria-label*="安全验证"]',
  ].join(',');
  function gate() {
    if (visible(security).some(n => n.checkVisibility({checkOpacity:true})) ||
        visible(dialogs + ',[class*="modal" i],[class*="popup" i]').some(n => outside(n) &&
          /拖动.{0,10}滑块|滑动验证|安全验证|图形验证|人机验证/.test(label(n)))) return 'verification';
    if (visible(dialogs + ',iframe[src*="passport."],iframe[src*="login"],input[type=tel]').some(outside) ||
        visible('button,[role=button],a').some(n => outside(n) && /^(立即)?登录$/.test(label(n)))) return 'login';
  }
  function state() {
    return gate() || (visible(editor + ',' + user + ',' + answer).length ? 'ready' : 'loading');
  }

  let active, dispatched, reloading = false;
  const event = async message => {
    const reply = await chrome.runtime.sendMessage(message).catch(() => null);
    if (!reply?.ok) throw Error('unavailable');
    return reply;
  };
  function check() {
    const reason = gate() || active?.stop;
    if (reason) throw Error(reason);
    // An SPA can briefly expose a draft route. It is never a binding.
    if (!/^\/quarkchat(?:\/[^/]+)?\/?$/.test(location.pathname)) throw Error('lost');
  }
  async function until(find, ms) {
    const deadline = Date.now() + ms;
    do {
      check();
      const found = find();
      if (found) return found;
      await wait(300);
    } while (Date.now() < deadline);
    throw Error('unavailable');
  }
  const hit = node => {
    const b = node.getBoundingClientRect();
    return !node.disabled && node.getAttribute('aria-disabled') !== 'true' &&
      node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
      node.contains(document.elementFromPoint(b.x + b.width/2, b.y + b.height/2));
  };
  function fresh() {
    const inputs = visible(editor);
    return landing() && !visible([user, answer, generating, cards].join(',')).length &&
      inputs.length === 1 && !plain(inputs[0].innerText) &&
      visible('.submit-button.search-bar-voice-input-icon').length === 1 && inputs[0];
  }
  function toggle(anchor) {
    (visible('span', anchor).find(n => label(n) === label(anchor)) || anchor).click();
  }
  async function newChat() {
    if (!landing()) {
      if (!formal()) throw Error('unavailable');
      // The open drawer hides the sidebar even though both sidebar copies remain mounted.
      if (visible(cards).length) {
        const refs = visible(answer + ' ' + reference);
        if (refs.length !== 1) throw Error('unavailable');
        toggle(refs[0]);
        await until(() => !visible(cards).length, 5000);
      }
      const button = await until(() => {
        const matches = visible('button,[role=button]').filter(n => outside(n) &&
          /^(发起)?新建?对话$/.test(label(n)) && hit(n));
        return matches.length === 1 && matches[0];
      }, 6000);
      check();
      if (!hit(button)) throw Error('unavailable');
      button.click();
    }
    const input = await until(fresh, 12000);
    await wait(450);
    check();
    if (fresh() !== input) throw Error('unavailable');
    return input;
  }
  async function submit({key,question}) {
    check();
    const previous = location.pathname;
    const input = await newChat();
    input.focus();
    await wait(200);
    check();
    if (fresh() !== input) throw Error('unavailable');
    const data = new DataTransfer();
    data.setData('text/plain',question);
    input.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
    function ready() {
      const [button,duplicate] = visible('.submit-button.active:not(.search-bar-voice-input-icon)');
      return landing() && !visible(user + ',' + answer).length && input.isConnected &&
        plain(input.innerText) === plain(question) && button && !duplicate && hit(button) && button;
    }
    const send = await until(ready, 6000);
    if (!(await event({kind:'boundary',key})).go) throw Error('unavailable');
    check();
    if (ready() !== send) throw Error('lost');
    dispatched = {key,previous};
    send.click();
  }

  function sources(ref) {
    const unique = new Map();
    for (const card of visible(cards)) {
      try {
        const data = JSON.parse(card.getAttribute('data-click-extra'));
        if (!ref || String(data.req_id ?? '') !== ref) continue;
        const url = new URL(data.ref_url || data.url);
        if (!['https:','http:'].includes(url.protocol) || url.username || url.password) continue;
        unique.set(url.href,{url:url.href,title:String(data.title || '').slice(0,500)});
      } catch { /* A malformed or stale source must not contaminate the current reply. */ }
    }
    return [...unique.values()];
  }
  function snapshot(root) {
    const markdown = '.qk-markdown,.qk-markdown-react,.markdown-pc-special-class';
    const exclude = '[data-card_name*=think],.answer-thinking-card,.answer-suggestion-card,.answer-document-card,[data-card_name=bar_workflow],button,[data-c=refer_panel]';
    const blocks = visible(markdown,root).filter(n => !n.closest(exclude));
    const text = blocks.filter(n => !blocks.some(p => p !== n && p.contains(n))).map(label).filter(Boolean).join('\n\n');
    const done = visible('[data-answer-feedback-toolbar=true],button[aria-label=复制回答],[data-testid=copy-answer]',root)
      .some(n => !n.closest(markdown));
    const retry = visible('button,[role=button]',root).some(n => !n.closest(markdown) && /^重试(回答)?$/.test(label(n)));
    if ((!done || !text) && retry) throw Error('interrupted');
    if (!done || !text) return;
    const anchor = visible(reference,root).filter(n => !n.closest(markdown)).at(-1);
    const ref = anchor?.id.slice('reference-link-anchor-'.length) || '';
    const total = anchor ? Number(label(anchor).match(/^([1-9]\d*)\s*[篇条]来源$/)?.[1] || 0) : 0;
    return {text,anchor,ref,total,retry};
  }
  async function collect({key,question,resume,path,turn}) {
    // Before binding, a continuation is only safe in the document that clicked Send.
    if (resume && (!path || !turn) && dispatched?.key !== key) throw Error('lost');
    const previous = dispatched?.key === key ? dispatched.previous : null;
    // On a reload the bridge must re-bind the same turn to the new document
    // before it can accept results. Check the previous path and ID first.
    let candidate, signature, since, opened, bound = false;
    const end = Date.now() + 110000;
    while (Date.now() < end) {
      await wait(450);
      check();
      const here = location.pathname;
      if ((path && path !== here) || (formal() && here === previous)) throw Error('lost');
      const users = visible(user), replies = visible(answer);
      if (!formal() || users.length !== 1 || replies.length !== 1) { signature = candidate = null; continue; }
      const [u] = users, [a] = replies;
      const id = u.getAttribute('data-chat-question-wrap');
      const bubble = u.querySelector('.question-text-card') || u;
      if (!id || id !== a.getAttribute('data-chat-answers-wrap') ||
          ![label(bubble),bubble.textContent].some(s => plain(s) === plain(question))) {
        signature = candidate = null; continue;
      }
      if (turn && turn !== id) throw Error('lost');
      if (!bound) {
        if (candidate?.path !== here || candidate.turn !== id) {candidate = {path:here,turn:id}; continue;}
        path = here;
        turn = id;
        await event({kind:'bound',key,path,turn});
        bound = true;
        continue;
      }
      const data = visible(generating).length || a.matches('[aria-busy=true]') ? null : snapshot(a);
      if (!data) { signature = null; continue; }
      const {text,anchor,ref,total,retry} = data;
      const current = JSON.stringify([text,ref,total]);
      if (signature !== current) { signature = current; since = Date.now(); continue; }
      const stable = Date.now() - since;
      if (stable < 1500) continue;
      if ((!ref || !total) && stable < (resume ? 6000 : 20000)) continue;
      if ((!ref || !total) && !resume && !opened && !retry && !visible('iframe').length) {
        const response = await event({kind:'reload',key});
        if (response.go) {
          check();
          if (location.pathname !== path || visible(generating).length || !a.isConnected) throw Error('lost');
          reloading = true;
          location.reload();
          return;
        }
      }
      if (opened && ref !== opened) throw Error('lost');
      const links = sources(ref);
      if (ref && !opened && !links.length) {
        opened = ref;
        toggle(anchor);
        since = Date.now();
        continue;
      }
      if (ref && links.length < Math.max(1,total) && stable < 6500) continue;
      await event({kind:'result',key,turn,text,ref,total,links});
      return;
    }
    throw Error('interrupted');
  }

  async function execute(job) {
    const key = job.key;
    active = {key};
    try {
      if (!job.resume) {
        if (dispatched?.key === key) throw Error('lost');
        await submit(job);
      }
      await collect(job);
    } catch (error) {
      const reason = ['login','verification','manual','interrupted','lost'].includes(error.message)
        ? error.message : 'unavailable';
      await event({kind:'pause',key,reason}).catch(() => {});
    } finally { active = null; }
  }
  async function poll() {
    if (reloading || !/^\/quarkchat(?:\/|$)/.test(location.pathname)) return;
    const observed = active;
    try {
      const status = state();
      const reply = await event({kind:'poll',state:status,path:location.pathname});
      if (observed && active === observed) {
        if (reply.held) observed.stop = 'manual';
        else if (reply.job && reply.job.key !== observed.key) observed.stop = 'unavailable';
      }
      if (!observed && !active && !reply.held && reply.job && status === 'ready') void execute(reply.job);
    } catch {
      if (observed && active === observed) observed.stop = 'unavailable';
    }
    setTimeout(poll,1500);
  }
  void poll();
})();
