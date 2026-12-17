import { $, element, button, icon, names, call, message } from './common.js';
import { reasons } from './results.js';

let alerts = [];
export const alertFor = platform => alerts.find(item => item.platform === platform);
const sent = item => item.stage === 'after_send';

function remaining(deadline) {
  const seconds = Math.ceil((Date.parse(deadline) - Date.now()) / 1000);
  if (!(seconds > 0)) return '正在确认结果';
  return '剩余 ' + Math.floor(seconds/60) + ' 分 ' + String(seconds%60).padStart(2,'0') + ' 秒';
}

function updateTime() {
  for (const node of document.querySelectorAll('[data-deadline]')) {
    node.textContent = remaining(node.dataset.deadline);
  }
}

export function showDeadline(clock, item) {
  clock.hidden = !item;
  if (item) {
    clock.dataset.deadline = item.deadline;
    clock.textContent = remaining(item.deadline);
  } else delete clock.dataset.deadline;
}

export function showGuide(platform) {
  const item = alertFor(platform);
  showDeadline($('window-time'), item);
  $('guide').textContent = item && sent(item)
    ? '请在原对话中完成验证。不要切换会话或重新发送问题。交还后系统会继续读取回答。'
    : '请在下方完成登录。提交短信验证码后，请留意是否还需手动完成图形验证。';
  $('done').textContent = item ? '结束接管并继续检测' : '结束接管';
}

function render(item, takeOver, quark) {
  const id = item.platform;
  const card = element('div','row incident');
  const details = element('div','incident-details');
  const title = names[id] + ' · 第 ' + (item.questionIndex + 1) + ' 题';
  const phase = sent(item) ? '只读取原对话，不重发' : '等待发送';
  const native = id === 'qwen' && quark;
  const reason = native?.notice || reasons[item.reason] || '请检查平台连接。';
  details.append(element('strong','',title + ' · ' + phase), element('div','',reason));
  const clock = element('span','countdown');
  clock.dataset.deadline = item.deadline;
  card.append(icon('alert'), details, clock);
  if (id !== 'deepseek') card.append(button(native?.label || '接管' + names[id], 'primary', () => takeOver(id)));
  return card;
}

export function watchAlerts(takeOver, onChange, quarkStatus) {
  let previous;
  async function poll() {
    try {
      const {items} = await call('alerts');
      message('alert-error');
      const quark = items.some(item => item.platform === 'qwen') && quarkStatus();
      const signature = JSON.stringify([items, quark]);
      if (signature !== previous) {
        previous = signature;
        alerts = items;
        $('alerts').replaceChildren(...items.map(item => render(item, takeOver, quark)));
        $('alerts').hidden = !items.length;
        updateTime();
        onChange();
      }
    } catch {
      // Keep existing alerts visible until we have a fresh answer.
      message('alert-error', '暂时无法刷新平台提醒，正在重试。');
    }
    setTimeout(poll, 3000);
  }
  setInterval(() => { if (alerts.length) updateTime(); }, 1000);
  void poll();
}
