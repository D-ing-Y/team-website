import { canTest, counts, showFleet } from './fleet.js';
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
const desktops = {};
const reading = {};
let changing = false, revision = 0;
const ready = id => desktops[id] ? !desktops[id].held && !desktops[id].reason && desktops[id].state === 'ready'
  : states[id] === 'configured' || states[id] === 'ready';
// An operator can test recovery of an expired login without a customer batch.
const testable = id => fleet ? (id==='deepseek' ? !$('target').value && ready(id) : canTest(id)) : ready(id) || (!desktops[id] && id !== 'deepseek' && states[id] === 'login');
const questions = () => $('prompt').value.split(/\r?\n/).filter(q => q.trim());
let deepseek, current, stopLogin;
let running = false, customerTask, timer;
let fleet=false;
const active = () => running || (!fleet && (!!customerTask || ids.some(alertFor)));

export function initDevices(){
  fleet=true;
  for(const id of ['fleet','capacity','dispatch','device-stats','target-label'])$(id).hidden=false;
  document.querySelector('#platforms > p').hidden=true;
  document.querySelector('nav a[href="#platforms"]').lastChild.textContent='采集管理';
  for(const a of document.querySelectorAll('a[href="#platforms"]:not(nav a)'))a.firstChild.textContent='采集管理';
  $('target').onchange=repaint;
}

function setConfig(data) {
  deepseek = data?.deepseek;
  states.deepseek = deepseek ? (deepseek.configured ? 'configured' : 'empty') : 'offline';
}

function desktopInfo(id) {
  const desktop = desktops[id];
  if (!desktop) return;
  const {state, held, reason} = desktop;
  const quark = desktop.transport === 'quark';
  const name = quark ? '夸克' : 'Chrome';
  const mac = quark && desktop.device !== 'windows';
  const device = mac ? 'Mac' : 'Windows 采集机';
  const original = device + '的' + name + '原窗口';
  const offline = state === 'offline';
  const notice = offline ? (mac ? '请在 Mac 的 apps/geo-worker 目录运行 node quark/start.mjs。'
    : '请检查 Windows 采集机的专用窗口和本机连接配置。') :
    state === 'loading' ? '正在等待' + name + '页面就绪。' :
    reason === 'capacity' ? '平台容量不足，请等待恢复。' :
    reason === 'verification' ? '请在' + original + '手动完成图形验证。' :
    reason === 'interrupted' ? '请在' + original + '检查本轮回答。' :
    reason === 'login' || (state === 'login' && !held) ? '请在' + original + '完成' + names[id] + '登录。' :
    held ? '自动操作已暂停，请在' + original + '处理。' : '';
  const status = offline ? '未连接' : held ? '接管中' : state === 'loading' ? '检查中'
    : notice ? '待处理' : state === 'busy' ? '使用中' : '已连接';
  const label = offline ? '连接说明' : held ? '查看接管' : '接管' + name;
  return {status, label, notice, name, device, title:mac ? '夸克浏览器 · Mac' : name + ' · Windows'};
}

function setBrowser(id, result) {
  states[id] = result.state;
  desktops[id] = result.transport ? result : null;
}

// A failed probe must never switch an operator from a desktop to noVNC.
async function checkBrowser(id) {
  if (changing && current === id) return false;
  const request = revision;
  reading[id] ??= call('login/' + id).catch(() => null).finally(() => { delete reading[id]; });
  const result = await reading[id];
  if (request !== revision) return false;
  if (result) setBrowser(id,result);
  else {
    states[id] = 'offline';
    if (desktops[id]) desktops[id] = {...desktops[id],state:'offline'};
  }
  return !!result;
}

function stateBadge(id) {
  if (desktops[id]) {
    const tone = desktops[id].state === 'offline' ? 'bad' : ready(id) ? 'ok' : 'wait';
    return element('span','state ' + tone,desktopInfo(id).status);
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
  label.append(element('small','',id === 'deepseek' ? '官方 API' : desktopInfo(id)?.title || '网页账号'));
  if(fleet && id!=='deepseek'){
    const c=counts(id);
    label.lastChild.textContent=c.busy+' 执行中 · '+c.failed+' 异常';
    row.append(avatar,label,element('span','resource',c.ready+' 可用 / '+c.idle+' 空闲'));
  }else row.append(avatar, label, stateBadge(id));
  return row;
}

function provider(id) {
  const card = element('article','panel');
  card.append(identity(id));
  if (desktops[id]) {
    const {notice,label,device,name} = desktopInfo(id);
    const manage = button(label,'',() => configure(id),'arrow');
    manage.setAttribute('aria-label',names[id] + ' · ' + label);
    const controls = element('div','actions');
    controls.append(manage);
    card.append(element('p','muted',notice || '请保持' + device + '上的' + name + '专用窗口打开。'), controls);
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

// Keep the controls mounted so polling cannot steal keyboard focus.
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

function renderDesktop() {
  const quark = desktopInfo('qwen');
  $('quark-test').hidden = !quark || !!alertFor('qwen');
  if (quark) {
    message('quark-summary','千问 · 夸克' + quark.status + (quark.notice ? '。' + quark.notice : ''));
    $('quark-manage').textContent = quark.label;
  }
  const desktop = desktops[current];
  if (!desktop || !modal.open || $('quark-login').hidden) return;
  const {notice, name, device} = desktopInfo(current);
  showDeadline($('quark-time'),alertFor(current));
  message('quark-status',notice || name + '已连接，接管后可在' + device + '上操作原窗口。');
  message('quark-guide',desktop.held
    ? '请勿切换对话或重发问题。完成后在此交还控制权。关闭此提示会保留接管状态。'
    : desktop.state === 'offline' ? '保持原窗口打开。连接恢复后，此处会自动更新。' : '接管期间，系统会暂停' + names[current] + '的自动操作。');
  const action = $('quark-action');
  action.hidden = desktop.state === 'offline';
  action.disabled = changing;
  action.textContent = desktop.held ? '交还' + name + '并恢复检测' : '接管' + name;
}

// Closing the instructions, navigating or signing out must never release a manual hold.
async function controlDesktop() {
  const id = current;
  const desktop = desktops[id];
  if (!desktop || changing || desktop.state === 'offline') return;
  const action = desktop.held ? 'close' : 'open';
  const url = desktop.transport === 'quark' ? 'quark' : 'native/' + id;
  changing = true;
  revision++;
  renderDesktop();
  message('dialog-error');
  try {
    setBrowser(id,await call(url,'POST',{action}));
    if (action === 'close' && current === id) {
      if (desktops[id].held) message('dialog-error',names[id] + '尚未就绪。请检查原窗口，完成验证后再交还。');
      else {
        modal.close();
        toast('已交还' + desktopInfo(id).name + '，正在检查' + names[id] + '状态');
      }
    }
  } catch (error) {
    if (current === id) message('dialog-error',error.message);
  } finally {
    changing = false;
    repaint();
  }
}
$('quark-action').onclick = controlDesktop;
$('quark-manage').onclick = () => configure('qwen');

function repaint() {
  renderDesktop();
  if (!$('platforms').hidden) $('providers').replaceChildren(...(fleet?['deepseek']:ids).map(provider));
  if (!$('overview').hidden) $('connections').replaceChildren(...ids.map(identity));
  for (const [id, pick] of choices) {
    if (!testable(id) && !running) pick.ariaPressed = 'false';
    pick.disabled = running || !testable(id);
    pick.title = fleet ? (testable(id) ? '' : '当前调度范围暂无可用设备') : desktops[id] ? desktopInfo(id).notice : ready(id) ? '' : testable(id) ? '可先开始测试，再接管浏览器完成登录' : labels[states[id]];
  }
  $('prompt').disabled = $('target').disabled = running;
  count();
}

export function setCustomerTask(task) {
  customerTask = task;
  repaint();
}

export async function refreshPlatforms() {
  if(fleet){
    const [data,config]=await Promise.all([call('devices'),call('config')]);
    showFleet(data);
    setConfig(config);
    return ids.filter(p=>p==='deepseek'?ready(p):counts(p).ready>0).length;
  }
  await Promise.all(ids.map(async id => {
    if (current === id && modal.open) return;
    if (id === 'deepseek') {
      setConfig(await call('config').catch(() => null));
      return;
    }
    return checkBrowser(id);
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
  if (id !== 'deepseek') {
    if (changing) return;
    const previous = desktops[id];
    const requestHold = !previous || (!previous.held && previous.state !== 'offline');
    if (!await checkBrowser(id)) return toast('暂时无法确认' + names[id] + '连接，请刷新后重试。');
    if (modal.open) return;
    if (desktops[id]) {
      open(id,'quark-login',names[id] + ' · ' + desktopInfo(id).name + '浏览器');
      renderDesktop();
      if (requestHold && !desktops[id].held) await controlDesktop();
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
  if(fleet)return;
  watchAlerts(configure, () => {
    updateTitle();
    if (stopLogin) showGuide(current);
    repaint();
  },desktopInfo);
  // The first page can be a task or usage view without a platform list.
  async function monitorDesktops() {
    if (!document.hidden) {
      const before = JSON.stringify(desktops);
      await Promise.all(ids.filter(id => desktops[id] || (desktops[id] === undefined && alertFor(id))).map(checkBrowser));
      if (before !== JSON.stringify(desktops)) {
        repaint();
        updateReady(ids.filter(ready).length);
      }
    }
    setTimeout(monitorDesktops,3000);
  }
  setTimeout(monitorDesktops,3000);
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
    const guide = fleet ? '请在采集管理查看执行设备和异常。' : paused.some(p => desktops[p]) ? '请查看上方提醒。' : '请通过上方提醒接管浏览器。';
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
    const run = await call('runs','POST',{questions:list,platforms,deviceId:$('target').value||undefined});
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
