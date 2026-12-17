import { $, element, button, logo, names, ids, message, toast, call } from './common.js';
import { openLogin } from './login.js';
import { alertFor, showGuide, showDeadline, watchAlerts } from './alerts.js';
import { showResults } from './results.js';

const states = Object.fromEntries(ids.map(id => [id, 'loading']));
const labels = {
  idle:'未登录', login:'需要登录', ready:'已登录', loading:'检查中', offline:'连接异常',
  busy:'使用中', configured:'已配置', empty:'未配置',
};
const modal = $('modal');
let quark, reading, changing = false, revision = 0;
const native = id => id === 'qwen' && quark;
const ready = id => native(id) ? !quark.held && !quark.reason && quark.state === 'ready'
  : states[id] === 'configured' || states[id] === 'ready';
// An operator can test recovery of an expired login without a customer batch.
const testable = id => ready(id) || (!native(id) && id !== 'deepseek' && states[id] === 'login');
const questions = () => $('prompt').value.split(/\r?\n/).filter(q => q.trim());
let deepseek, current, stopLogin;
let running = false, customerTask, timer;
const active = () => running || !!customerTask || ids.some(alertFor);

function setConfig(data) {
  deepseek = data?.deepseek;
  states.deepseek = deepseek ? (deepseek.configured ? 'configured' : 'empty') : 'offline';
}

function quarkInfo() {
  if (!quark) return;
  const {state, held, reason} = quark;
  const offline = state === 'offline';
  const notice = offline ? '请在 Mac 的 geo-qa 目录运行 node quark/start.mjs。' :
    state === 'loading' ? '正在等待夸克页面就绪。' :
    reason === 'verification' ? '请在 Mac 的夸克原窗口手动完成图形验证。' :
    reason === 'interrupted' ? '请在 Mac 的夸克原窗口检查本轮回答。' :
    reason === 'login' || (state === 'login' && !held) ? '请在 Mac 的夸克窗口完成千问登录。' :
    held ? '自动操作已暂停，请在 Mac 的夸克原窗口处理。' : '';
  const status = offline ? '未连接' : held ? '接管中' : state === 'loading' ? '检查中'
    : notice ? '待处理' : state === 'busy' ? '使用中' : '已连接';
  const label = offline ? '连接说明' : held ? '查看接管' : '接管夸克';
  return {status, label, notice};
}

function setQwen(result) {
  states.qwen = result.state;
  quark = result.transport === 'quark' ? result : null;
}

// Older deployments still use the remote desktop. Never infer that route from a failed request.
async function checkQwen() {
  if (changing) return false;
  const request = revision;
  reading ??= call('login/qwen').catch(() => null).finally(() => { reading = undefined; });
  const result = await reading;
  if (request !== revision) return false;
  if (result) setQwen(result);
  else {
    states.qwen = 'offline';
    if (quark) quark = {...quark, state:'offline'};
  }
  return !!result;
}

function stateBadge(id) {
  if (native(id)) {
    const tone = quark.state === 'offline' ? 'bad' : ready(id) ? 'ok' : 'wait';
    return element('span','state ' + tone,quarkInfo().status);
  }
  if (alertFor(id)) return element('span','state wait','待处理');
  const state = states[id];
  const tone = ready(id) ? 'ok' : state === 'busy' ? 'live' : state === 'offline' ? 'bad' : 'wait';
  return element('span', 'state ' + tone, labels[state] || labels.offline);
}

function identity(id) {
  const row = element('div','row');
  const avatar = element('span','avatar ' + id);
  avatar.append(logo(id));
  const label = element('div','provider-label',names[id]);
  label.append(element('small','',id === 'deepseek' ? '官方 API' : native(id) ? '夸克浏览器 · Mac' : '网页账号'));
  row.append(avatar, label, stateBadge(id));
  return row;
}

function provider(id) {
  const card = element('article','panel');
  card.append(identity(id));
  if (native(id)) {
    const {notice,label} = quarkInfo();
    const manage = button(label,'',() => configure(id),'arrow');
    manage.setAttribute('aria-label','千问 · ' + label);
    const controls = element('div','actions');
    controls.append(manage);
    card.append(element('p','muted',notice || '请保持 Mac 上的夸克千问窗口打开。'), controls);
    return card;
  }
  const web = id !== 'deepseek';
  const prompts = {
    idle:'登录后可用于检测和内部测试。',
    login:'请接管浏览器，按平台提示完成登录或图形验证。',
    ready:'登录状态由平台浏览器保留。',
    empty:'请设置 API Key 和模型。',
    configured:'当前模型 · ' + (deepseek?.model || ''),
    busy:'正在处理请求，请稍后刷新。',
    offline:'检查服务及网络连接后重试。',
    loading:'正在确认连接状态。',
  };
  card.append(element('p','muted',alertFor(id) ? '请接管浏览器处理上方提醒。' : prompts[states[id]]));
  const controls = element('div','actions');
  const recovering = web && (alertFor(id) || customerTask?.paused.includes(id));
  if (web && ready(id) && !recovering) {
    const disconnect = button('断开账号','plain',() => confirmRemoval(id),'exit');
    disconnect.setAttribute('aria-label', names[id] + ' · 断开账号');
    disconnect.disabled = active();
    controls.append(disconnect);
  }
  const label = web ? (ready(id) || recovering ? '接管浏览器' : states[id] === 'login' ? '继续验证' : '登录账号') :
    (ready(id) ? '更新配置' : '配置 API');
  const edit = button(label,'',() => configure(id),web ? 'qr' : 'key');
  edit.setAttribute('aria-label', names[id] + ' · ' + label);
  edit.disabled = web ? states[id] === 'loading' && !recovering : active() || !deepseek;
  controls.append(edit);
  card.append(controls);
  return card;
}

// Keep the four controls mounted so polling cannot steal keyboard focus.
const choices = new Map();
for (const id of ids) {
  const pick = button(names[id], '', () => {
    pick.ariaPressed = String(pick.ariaPressed !== 'true');
    message('test-error');
    count();
  });
  pick.prepend(logo(id));
  pick.disabled = true;
  pick.ariaPressed = 'false';
  choices.set(id, pick);
  $('choices').append(pick);
}

function renderQuark() {
  $('quark-test').hidden = !quark || !!alertFor('qwen');
  if (!quark) return;
  const {status,label,notice} = quarkInfo();
  message('quark-summary','千问 · 夸克' + status + (notice ? '。' + notice : ''));
  $('quark-manage').textContent = label;
  if (!modal.open || $('quark-login').hidden) return;
  showDeadline($('quark-time'),alertFor('qwen'));
  message('quark-status',notice || '夸克已连接，接管后可在 Mac 上操作原窗口。');
  message('quark-guide',quark.held
    ? '请勿切换对话或重发问题。完成后在此交还控制权。关闭此提示会保留接管状态。'
    : quark.state === 'offline' ? '保持原窗口打开。连接恢复后，此处会自动更新。' : '接管期间，系统会暂停千问的自动操作。');
  const action = $('quark-action');
  action.hidden = quark.state === 'offline';
  action.disabled = changing;
  action.textContent = quark.held ? '交还夸克并恢复检测' : '接管夸克';
}

// Closing the instructions, navigating or signing out must never release a manual hold.
async function controlQuark() {
  if (!quark || changing || quark.state === 'offline') return;
  const action = quark.held ? 'close' : 'open';
  changing = true;
  revision++;
  renderQuark();
  message('dialog-error');
  try {
    setQwen(await call('quark','POST',{action}));
    if (action === 'close' && current === 'qwen') {
      if (quark.held) message('dialog-error','千问尚未就绪。请检查原窗口，完成验证后再交还。');
      else {
        modal.close();
        toast('已交还夸克，正在检查千问状态');
      }
    }
  } catch (error) {
    if (current === 'qwen') message('dialog-error',error.message);
  } finally {
    changing = false;
    repaint();
  }
}
$('quark-action').onclick = controlQuark;
$('quark-manage').onclick = () => configure('qwen');

function repaint() {
  renderQuark();
  if (!$('platforms').hidden) $('providers').replaceChildren(...ids.map(provider));
  if (!$('overview').hidden) $('connections').replaceChildren(...ids.map(identity));
  for (const [id, pick] of choices) {
    if (!testable(id) && !running) pick.ariaPressed = 'false';
    pick.disabled = running || !testable(id);
    pick.title = native(id) ? quarkInfo().notice : ready(id) ? '' : testable(id) ? '可先开始测试，再接管浏览器完成登录' : labels[states[id]];
  }
  $('prompt').disabled = running;
  count();
}

export function setCustomerTask(task) {
  customerTask = task;
  repaint();
}

export async function refreshPlatforms() {
  await Promise.all(ids.map(async id => {
    if (current === id && modal.open) return;
    if (id === 'qwen') return checkQwen();
    if (id === 'deepseek') {
      setConfig(await call('config').catch(() => null));
      return;
    }
    const result = await call('login/' + id).catch(() => ({state:'offline'}));
    if (current !== id || !modal.open) states[id] = result.state;
  }));
  return ids.filter(ready).length;
}

function open(id, pane, title) {
  current = id;
  for (const part of ['key-form','web-login','quark-login','confirm']) $(part).hidden = part !== pane;
  modal.classList.toggle('login', pane === 'web-login');
  $('modal-title').textContent = title;
  $('modal-logo').src = logo(id).src;
  message('dialog-error');
  if (!modal.open) modal.showModal();
}

function confirmRemoval(id) {
  const web = id !== 'deepseek';
  $('confirm-text').textContent = web
    ? '断开后，所有客户检测都将无法使用此平台，直至重新登录。此操作不会在平台上注销账号。'
    : '移除后，所有客户检测都将无法使用 DeepSeek，直至重新配置。';
  $('yes').textContent = web ? '确认断开' : '确认移除';
  open(id, 'confirm', (web ? '断开' : '移除') + names[id] + (web ? '账号' : '配置'));
  $('no').focus();
}

async function configure(id) {
  if (id === 'qwen') {
    if (changing) return;
    const requestHold = !quark || (!quark.held && quark.state !== 'offline');
    if (!await checkQwen()) return toast('暂时无法确认千问连接，请刷新后重试。');
    if (modal.open) return;
    if (quark) {
      open(id,'quark-login','千问 · 夸克浏览器');
      renderQuark();
      if (requestHold && !quark.held) await controlQuark();
      return;
    }
  }
  if (id === 'deepseek') {
    $('key-form').reset();
    $('model').value = deepseek.model;
    $('remove').hidden = !ready(id);
    open(id, 'key-form', 'DeepSeek API 配置');
    $('api-key').focus();
  } else {
    open(id,'web-login','接管' + names[id] + '浏览器');
    showGuide(id);
    stopLogin = openLogin(id, () => {
      states[id] = 'loading';
      modal.close();
      repaint();
      toast('已交还' + names[id] + '浏览器，正在检查平台状态');
    });
  }
}

export function monitorPlatforms(updateTitle, updateReady) {
  watchAlerts(configure, () => {
    updateTitle();
    if (stopLogin) showGuide(current);
    repaint();
  },quarkInfo);
  // The first page can be a task or usage view without a platform list.
  async function monitorQuark() {
    if (!document.hidden && (quark || (quark === undefined && alertFor('qwen')))) {
      const before = quark;
      await checkQwen();
      if (JSON.stringify(before) !== JSON.stringify(quark)) {
        repaint();
        updateReady(ids.filter(ready).length);
      }
    }
    setTimeout(monitorQuark,3000);
  }
  setTimeout(monitorQuark,3000);
}

modal.onclose = () => {
  stopLogin?.();
  stopLogin = current = undefined;
  $('key-form').reset();
};
$('close').onclick = $('cancel').onclick = $('no').onclick = () => modal.close();
$('remove').onclick = () => confirmRemoval('deepseek');

async function change(action, save, text) {
  action.disabled = true;
  const id = current;
  try {
    await save(id);
    if (id === current) modal.close();
    repaint();
    toast(names[id] + text);
  } catch (error) {
    if (id === current) message('dialog-error',error.message);
  } finally { action.disabled = false; }
}

$('key-form').onsubmit = event => {
  event.preventDefault();
  const key = $('api-key').value.trim();
  const model = $('model').value.trim();
  if (!key || !model) return message('dialog-error','请填写 API Key 和模型名称。');
  void change($('save'), async () => {
    setConfig(await call('config/deepseek','PUT',{key,model}));
  }, ' 已保存');
};

$('yes').onclick = () => change($('yes'), async id => {
  if (id === 'deepseek') setConfig(await call('config/deepseek','DELETE'));
  else {
    const {state} = await call('login/' + id, 'POST', {action:'disconnect'});
    if (state !== 'idle') throw new Error('平台浏览器忙，请稍后重试。');
    states[id] = 'idle';
  }
}, ' 连接已移除');

function count() {
  const list = questions();
  const platforms = ids.filter(id => choices.get(id).ariaPressed === 'true' && (running || testable(id)));
  $('size').textContent = list.length + ' / 10 题 · ' + platforms.length + ' 个平台' +
    (customerTask ? ' · 客户任务执行中' : !ids.some(testable) ? ' · 请先连接平台' : '');
  $('run').disabled = active() || !platforms.length || !list.length || list.length > 10;
  return {list, platforms};
}
$('prompt').oninput = () => { message('test-error'); count(); };

function testPosition(progress) {
  $('progress').textContent = progress;
  $('test-reference').hidden = !progress;
  $('test-position').textContent = progress;
}

function forget() {
  clearTimeout(timer);
  sessionStorage.removeItem('geo.test.id');
  $('results').replaceChildren(element('div','empty','提交测试后可在这里查看回答与联网来源'));
  testPosition('');
  $('forget').hidden = true;
  message('pending');
  running = false;
  repaint();
}
$('forget').onclick = forget;

// Only the opaque test reference survives a refresh. Nothing here enters customer reporting.
async function poll(id) {
  try {
    const run = await call('runs/' + encodeURIComponent(id));
    running = run.status !== 'completed';
    testPosition(run.finished + ' / ' + run.total + ' 完成');
    $('forget').hidden = running;
    const paused = run.paused_platforms;
    const guide = quark && paused.includes('qwen') ? '请查看上方提醒。' : '请通过上方提醒接管浏览器。';
    message('pending', paused.length ? paused.map(p => names[p]).join('、') + ' 等待处理，' + guide : '');
    showResults(run);
    if (running) timer = setTimeout(() => poll(id), 2500);
    else {
      await refreshPlatforms();
      repaint();
    }
  } catch (error) {
    if ([401,403,404,410].includes(error.status)) {
      forget();
      message('test-error', error.message);
      return;
    }
    message('pending','暂时无法查询，正在重试。系统不会再次发送问题。');
    timer = setTimeout(() => poll(id), 5000);
  }
}

export function restoreTest() {
  const id = sessionStorage.getItem('geo.test.id');
  if (!id) return;
  running = true;
  testPosition('正在读取进度…');
  repaint();
  void poll(id);
}

$('run').onclick = async () => {
  const {list, platforms} = count();
  if ($('run').disabled) return;
  if (list.some(q => q.length > 4000)) return message('test-error','每题最多 4000 字符。');
  running = true;
  repaint();
  message('test-error');
  $('forget').hidden = true;
  try {
    const run = await call('runs','POST',{questions:list,platforms});
    sessionStorage.setItem('geo.test.id',run.run_id);
    $('results').replaceChildren();
    testPosition('0 / ' + run.total + ' 完成');
    message('pending','已提交，等待平台回答。');
    void poll(run.run_id);
  } catch (error) {
    running = false;
    $('forget').hidden = !$('results').querySelector('article');
    message('test-error',error.message + ' 请先核对执行状态，避免重复发送。');
    repaint();
  }
};
