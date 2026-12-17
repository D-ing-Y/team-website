// Keep page-specific selectors here. The web clients do not publish a stable DOM contract.
export const qwen = {
  promotion: '[role="dialog"][data-promotion-popup-id]',
  login: 'iframe[src*="passport.qianwen.com"], [role="alert-biz-modal"] iframe[src*="login"]',
  newChat: /^新建?对话$/,
  mode: 'button[aria-haspopup="menu"]:is([aria-label="快速"], [aria-label="思考研究"])',
  research: 'button[aria-label="思考研究"][aria-pressed]:not([aria-haspopup="menu"])',
  researchBadge: /^(?:Qwen|千问)[ -](?:思考研究|深度研究|深度思考)$/,
  editor: '[data-slate-editor="true"][contenteditable="true"], [role="textbox"][contenteditable="true"]',
  send: 'button[aria-label="发送消息"]',
  user: '[data-chat-question-wrap]',
  prompt: '.question-text-card',
  assistant: '[data-chat-answers-wrap]',
  body: '.qk-markdown, .qk-markdown-react, .answer-common-card .markdown-pc-special-class:not(:has(.qk-markdown, .qk-markdown-react))',
  exclude: [
    '[data-card_name="bar_workflow"]', '[data-card_name*="think"]', '.answer-thinking-card', '.answer-reasoning-card',
    '[data-testid="qianwen-layout-right-panel"]', '[data-c="refer_panel"]', '[data-card_name*="suggest"]',
    '[data-card_name*="follow_up"]', '.answer-suggestion-card', '.answer-document-card',
  ].join(', '),
  done: '[data-answer-feedback-toolbar="true"], button[aria-label="复制回答"], [data-testid="copy-answer"]',
  stop: 'button[aria-label="停止回答"], button[aria-label="停止生成"], button[aria-label="停止输出"]',
  streaming: '.answer-receiving-card, .qk-md-printing-text, .answer-common-card[aria-busy="true"]',
  reference: '[id^="reference-link-anchor-"]',
  search: '[id^="reference-link-anchor-"], [data-card_name="bar_workflow"]',
  panel: '[data-testid="qianwen-layout-right-panel"]',
  cards: '[data-c="refer_panel"][data-d="card"]',
};

export const yuanbao = {
  login: '.hyc-login-v2, iframe[src*="open.weixin.qq.com/connect/qrconnect"]',
  newChat: '.yb-new-chat-entry__item, .yb-common-nav__trigger[data-desc="new-chat"], [dt-button-id="new_temp_chat"]',
  mode: 'button[data-thinking-mode-switcher-trigger="true"]',
  quick: '[role="menuitemradio"]',
  think: '[dt-button-id="deep_think"]',
  internet: '[dt-button-id="internet_search"]',
  editor: '.ql-editor[contenteditable="true"]',
  send: '#yuanbao-send-btn',
  user: '.agent-chat__list__item--human, .agent-chat__bubble--human',
  prompt: '.hyc-content-text',
  assistant: '.agent-chat__list__item--ai, .agent-chat__conv--ai__speech_show',
  body: '.hyc-content-md, .hyc-content-md-done',
  done: '.hyc-content-md-done',
  exclude: '.agent-chat__conv--ai__think, .hyc-component-deep-search-agent__think-container, .hyc-component-deep-search-agent__think, .agent-dialogue-references, .agent-chat__conv--ai__toolbar',
  copy: '.agent-chat__toolbar .agent-chat__question-toolbar__copy-wrapper, .agent-chat__conv--ai__toolbar [class*="ToolbarCopy_copyIconWrap"]',
  stop: 'button[aria-label="停止生成"], button[aria-label="停止回答"], [dt-button-id="stop_generate"], [dt-button-id="stop_answer"]',
  search: '[class*="ToolbarSearchGuid_searchGuidTool"]',
  panel: '.agent-dialogue-references',
  cards: '.agent-dialogue-references__item',
  card: '.hyc-common-markdown__ref_card',
  title: '.hyc-common-markdown__ref_card-title',
  site: '.hyc-common-markdown__ref_card-foot__source_txt',
};

// Doubao renders a ProseMirror editor on the current site. Older accounts can
// have a textarea and explicit receive_message nodes instead of message rows.
const sender = ':is([data-testid="send_message"], [class*="bg-g-send-msg-bubble"])';
const markdown = ':is(.flow-markdown-body, [class*="md-box-root"], [data-testid="message_text_content"])';
const row = ':is([data-testid="union_message"], [data-testid="message-block-container"], [data-message-id], [class*="inner-item-"], [class*="top-item-"])';
export const doubao = {
  url: 'https://www.doubao.com/chat/',
  guidance: '[data-testid="flow_chat_guidance_page"]',
  messages: '[data-testid="union_message"], [data-testid="message-block-container"], [data-testid="message-list"] [data-message-id]',
  signIn: '[data-testid="to_login_button"]',
  login: '[data-testid="login_content"], [data-testid="login_phone_verify_button"], #captcha_container, iframe[src*="verifycenter"]',
  newChat: ':is([data-testid="create_conversation_button"] [role="button"], button[data-testid="create_conversation_button"]):not(:disabled, [aria-disabled="true"], [aria-disabled="true"] *)',
  mode: '[data-testid="chat_input_action_mode"]',
  switcher: '[data-testid="conversation-mode-switch"]',
  model: '[data-testid="chat_input_action_model"]',
  editor: '[data-testid="chat_input_input"] [contenteditable="true"], [data-testid="chat_input"] .ProseMirror[contenteditable="true"], textarea[data-testid="chat_input_input"], [data-testid="chat_input"] textarea',
  send: '[data-testid="chat_input_send_button"], [data-testid="chat_input"] button[aria-label="发送"]',
  stop: '[data-testid="chat_input_stop_button"], [data-testid="chat_input"] button[aria-label*="停止"]',
  user: sender,
  prompt: '[data-testid="message_text_content"], [class*="bg-g-send-msg-bubble"], [data-testid="message_content"]',
  assistant: row + ':not(' + sender + '):not(:has(' + sender + ')):has(' + markdown + '), [data-testid="receive_message"], [class*="bg-g-receive-msg-bubble"]',
  body: markdown,
  done: '[data-foundation-type="receive-message-action-bar"], [data-testid="message_action_bar"], [data-testid="receive_message_action_bar"], [data-testid="copy_message"], [data-testid="message_action_copy"], button[aria-label="复制回答"]',
  search: '[data-testid*="reference"], [data-testid*="search_result"], [data-testid*="citation"], [class*="reference-count"], [class*="search-result-count"], [class*="search-status"]',
  workflow: '[data-copy-ignore]',
  toolLinks: 'a[href][data-thinking-box-tool-call="true"][data-tool-call-item-id]',
  panel: ':is([data-testid*="reference_panel"], [data-testid*="reference_list"], [data-testid*="search_result_panel"], [data-testid="canvas_panel_container"], [class*="reference-panel"], [class*="reference-list"], [class*="search-result-list"], [class*="citation-panel"])',
  cards: ':is(a[href], [data-url])',
};

export const selectors = { doubao, qwen, yuanbao };
