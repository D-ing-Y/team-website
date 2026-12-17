import type { Page } from 'playwright';

// Offline fixtures use a real document URL so each send can create a SPA route.
export async function loadChatPage(page: Page, html: string) {
  const url = 'https://chat.example/';
  await page.route(url, route => route.fulfill({ contentType:'text/html; charset=utf-8', body:html }));
  await page.goto(url);
}

export const qwen = `
  <button id="qwen-new" onclick="
    history.replaceState({}, '', '/');
    thread.replaceChildren();
    panel.hidden=true;
    document.querySelector('[data-slate-editor]').replaceChildren();
    document.body.dataset.newChats=String(Number(document.body.dataset.newChats || 0) + 1);
  ">新建对话</button>
  <button id="mode" aria-label="思考研究" aria-haspopup="menu" onclick="quick.hidden=false">模式</button>
  <button id="quick" hidden onclick="mode.setAttribute('aria-label','快速');quick.hidden=true">快速</button>
  <div data-slate-editor="true" contenteditable="true"></div>
  <button aria-label="发送消息" onclick="submitQuestion()">发送</button>
  <main id="thread"><div data-chat-question-wrap="previous">原问题</div></main>
  <section hidden id="panel" data-testid="qianwen-layout-right-panel">
    <div data-c="refer_panel" data-d="card" data-click-extra='{"req_id":"other","url":"https://old.example/"}'>其他对话</div>
    <div data-c="refer_panel" data-d="card" data-click-extra='{"req_id":"now","ref_url":"https://current.example/","title":"来源"}'>新资料</div>
  </section>
  <script>
    let sent = 0;
    function submitQuestion() {
      const prompt = document.querySelector('[contenteditable]').innerText;
      document.body.dataset.prompt = prompt;
      document.body.dataset.sent = ++sent;
      history.replaceState({}, '', '/c/fixture-' + sent);
      thread.innerHTML =
        '<div data-chat-question-wrap="id-' + sent + '"><span class="question-text-card"></span></div>' +
        '<div data-chat-answers-wrap="other"><div class="answer-common-card"><div class="qk-markdown">旧回答</div></div></div>' +
        '<div data-chat-answers-wrap="id-' + sent + '">' +
          '<div class="answer-common-card"><div class="qk-markdown">生成中</div></div></div>';
      thread.querySelector('.question-text-card').textContent = prompt;
      if (document.body.dataset.interrupt) return;
      const answer = thread.lastElementChild;
      setTimeout(() => {
        answer.querySelector('.qk-markdown').innerText = '回答 ' + sent;
        answer.insertAdjacentHTML('beforeend', '<div data-answer-feedback-toolbar="true">反馈</div>' +
          '<button id="reference-link-anchor-now" onclick="panel.hidden=false">1 篇来源</button>');
      }, 100);
    }
  </script>`;

export const yuanbao = `
  <button class="yb-new-chat-entry__item" onclick="thread.replaceChildren();drawer.hidden=true">新对话</button>
  <button dt-button-id="deep_think" aria-pressed="true" onclick="this.setAttribute('aria-pressed','false')">思考</button>
  <button dt-button-id="internet_search" aria-pressed="false" onclick="this.setAttribute('dt-internet-search','openInternetSearch')">联网</button>
  <div class="ql-editor" contenteditable="true"></div>
  <button id="yuanbao-send-btn" onclick="submitQuestion()">发送</button>
  <main id="thread"></main>
  <section hidden id="drawer" class="agent-dialogue-references">
    <div class="agent-dialogue-references__item">
      <div class="hyc-common-markdown__ref_card" data-url="https://brand.example/foo">
        <span class="hyc-common-markdown__ref_card-title">标题</span>
        <span class="hyc-common-markdown__ref_card-foot__source_txt">网站名</span>
      </div>
    </div>
  </section>
  <script>
    function submitQuestion() {
      document.body.dataset.sent = Number(document.body.dataset.sent || 0) + 1;
      history.replaceState({}, '', '/chat/agent/fixture-' + document.body.dataset.sent);
      thread.innerHTML =
        '<div class="agent-chat__list__item--human"><div class="hyc-content-text"></div></div>' +
        '<div class="agent-chat__list__item--ai">' +
          '<div class="agent-chat__conv--ai__speech_show">' +
            '<div class="hyc-content-md hyc-content-md-done">已搜索完成 https://brand.example/foo</div>' +
          '</div>' +
          '<div class="agent-chat__conv--ai__toolbar"><div class="agent-chat__toolbar">' +
            '<button class="agent-chat__question-toolbar__copy-wrapper" aria-label="复制回答">复制</button>' +
          '</div></div>' +
        '</div>';
      thread.querySelector('.hyc-content-text').innerText = document.querySelector('.ql-editor').innerText;
      if (document.body.dataset.sources) thread.lastElementChild.insertAdjacentHTML('beforeend',
        '<button class="ToolbarSearchGuid_searchGuidTool" onclick="drawer.hidden=false">参考资料</button>');
      if (document.body.dataset.login) thread.insertAdjacentHTML('afterend','<section class="hyc-login-v2">扫码登录</section>');
    }
  </script>`;

// A local, synthetic Doubao page. The public login and composer use these
// controls, while the response and reference markup still need account testing.
export const doubao = `
  <div data-testid="create_conversation_button"><div role="button"
    onclick="thread.replaceChildren();drawer.hidden=true;resetEditor();history.replaceState({}, '', '/chat/')">新对话</div></div>
  <div data-testid="conversation-mode-switch"><button onclick="chatMode.innerText='对话'">对话</button></div>
  <section data-testid="chat_input">
    <button id="chatMode" data-testid="chat_input_action_mode">对话</button>
    <button id="model" data-testid="chat_input_action_model" onclick="quick.hidden=false">快速</button>
    <button id="quick" hidden onclick="model.innerText='快速';this.hidden=true">快速</button>
    <div data-testid="chat_input_input"><div class="tiptap ProseMirror" contenteditable="true"></div></div>
    <button data-testid="chat_input_send_button" aria-label="发送" onclick="submitDoubao()">发送</button>
    <button hidden id="stop" data-testid="chat_input_stop_button">停止生成</button>
  </section>
  <main id="thread"><section data-testid="send_message">旧提问</section></main>
  <aside hidden id="drawer" data-testid="reference_panel">
    <a href="https://current.example/article"><span class="title">本轮资料</span><small class="site-name">测试站</small></a>
    <a href="https://current.example/article">重复资料</a>
    <a href="javascript:void(0)">无效</a>
    <a href="https://earlier.example/" data-message-id="previous">上一轮</a>
  </aside>
  <script>
    function resetEditor() {
      const el = document.querySelector('[contenteditable], textarea');
      if (el.tagName === 'TEXTAREA') el.value = '';
      else el.replaceChildren();
    }
    function submitDoubao() {
      const state = document.body.dataset;
      const editor = document.querySelector('[contenteditable], textarea');
      const text = editor.value ?? editor.innerText;
      state.prompt = text;
      state.sent = Number(state.sent || 0) + 1;
      history.replaceState({}, '', '/chat/' + state.sent);
      thread.innerHTML =
        '<section data-testid="union_message"><div data-testid="send_message"><div data-testid="message_text_content"></div></div></section>' +
        '<section class="top-item-abcd" data-message-id="answer-' + state.sent + '">' +
        '<div class="md-box-root"><div class="flow-markdown-body">正在生成</div></div></section>';
      thread.querySelector('[data-testid="message_text_content"]').innerText = state.mismatch ? '无关问题' : text;
      const answer = thread.lastElementChild;
      const body = answer.querySelector('.flow-markdown-body');
      document.getElementById('stop').hidden = false;
      if (state.login) {
        thread.insertAdjacentHTML('afterend','<div data-testid="login_content">登录以解锁更多功能</div>');
        return;
      }
      if (state.interrupt) return;
      answer.insertAdjacentHTML('beforeend','<div data-foundation-type="receive-message-action-bar">复制</div>');
      setTimeout(() => {
        body.innerText = '测试回答 ' + state.sent;
        if (state.sources) answer.insertAdjacentHTML('beforeend',
          '<button onclick="drawer.hidden=false">参考了 3 篇资料</button>');
        if (state.fake) body.insertAdjacentHTML('beforeend',
          '<button data-testid="search_result">已搜索 3 篇资料</button><a href="https://fake.example/">参考资料</a>');
        if (!state.keepStop) document.getElementById('stop').hidden = true;
      }, 250);
    }
  </script>`;
