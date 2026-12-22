// Both build steps use the same explicit release manifest. No profiles or configuration.
export const modules = [
  'packages/contracts/types',
  ...['config','http','quark/bridge','quark/server',
    'web/conversation','web/doubao-turn','web/index','web/qwen-answer','web/qwen-mode',
    'web/selectors','web/sources','web/verification','web/yuanbao-answer','web/yuanbao-search',
  ].map(name => 'packages/shared/' + name),
  ...['classic','doubao','kimi','page-utils','server','session','wenxin'].map(name => 'apps/geo-worker/platforms/' + name),
];
export const scripts = [
  'windows/agent.mjs','windows/preferences.mjs','windows/host.mjs','windows/start.mjs','windows/desktop.mjs','browser/chrome.mjs','connection/link.mjs',
  'quark/start.mjs','quark/windows.mjs','quark/page.js',
];
export const commands = ['GEO-Worker.cmd','GEO-Link.cmd','GEO-Start.cmd'];
export const files = [
  ...commands,
  ...['package.json','package-lock.json',...scripts,...modules.map(name => 'dist/' + name + '.js')]
    .map(name => 'worker/' + name),
];
