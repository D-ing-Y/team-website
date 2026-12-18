import { $, icon, element, logo, names, ids } from './common.js';
import { reasons } from './results.js';

const beijing = { timeZone:'Asia/Shanghai' };
const number = value => Number(value).toLocaleString('zh-CN');
const sum = (items, field) => items.reduce((n, row) => n + Number(row[field]), 0);
const date = value => new Date(value).toLocaleString('zh-CN', { ...beijing, hour12:false });
const today = () => new Date().toLocaleDateString('sv-SE', beijing);
export const customerKinds = {production:'正式客户',development:'内部开发'};
let accounts = [];

function customerOptions() {
  const selected = $('customer').value;
  const kind = $('usage-kind').value;
  const visible = accounts.filter(row => !kind || row.kind === kind);
  const options = visible.map(row => new Option(row.name + ' · ' + row.id, row.id));
  $('customer').replaceChildren(new Option('全部客户',''), ...options);
  if (visible.some(row => row.id === selected)) $('customer').value = selected;
}
$('usage-kind').onchange = customerOptions;

export function resetFilters() {
  $('usage-kind').value = $('customer').value = $('platform').value = '';
  customerOptions();
  $('start').value = $('end').value = today();
}

export function openCustomerUsage(customer, customers) {
  resetFilters();
  accounts = customers;
  $('usage-kind').value = customer.kind;
  customerOptions();
  $('customer').value = customer.id;
  location.hash = 'usage';
}

export function clearUsage() {
  accounts = [];
  $('customer').replaceChildren();
  $('totals').replaceChildren();
  $('breakdown').replaceChildren();
}
for (const id of ids) $('platform').add(new Option(names[id],id));
resetFilters();

export function filterQuery() {
  const query = new URLSearchParams();
  if (!$('start').value || !$('end').value || $('start').value > $('end').value) {
    throw new Error('请选择有效的日期范围，结束日期应不早于开始日期。');
  }
  query.set('start', $('start').value);
  query.set('end', $('end').value);
  if ($('usage-kind').value) query.set('kind', $('usage-kind').value);
  if ($('customer').value) query.set('customerId', $('customer').value);
  if ($('platform').value) query.set('platform', $('platform').value);
  return query.toString();
}

function indicator(label, value, glyph, accent='') {
  const panel = element('div', 'panel metric ' + accent);
  const title = element('div','row', label);
  title.append(icon(glyph));
  panel.append(title, element('strong', '', value));
  return panel;
}

export function table(headings, body, emptyMessage) {
  if (!body.length) return element('div','empty',emptyMessage);
  const container = element('div','table-wrap');
  const grid = element('table');
  const head = grid.createTHead().insertRow();
  for (const title of headings) head.append(element('th','',title));
  const data = grid.createTBody();
  for (const row of body) {
    const tr = data.insertRow();
    for (const field of row) tr.insertCell().append(field);
  }
  container.append(grid);
  return container;
}

function customer(item) {
  const label = element('div','customer', item.customerName);
  label.append(element('small','code',item.customerId));
  return label;
}

export function platform(id) {
  const provider = element('span','provider',names[id]);
  provider.prepend(logo(id));
  return provider;
}

function state(item) {
  const wrap = element('div','task-state');
  const badge = item.status === 'running' ?
    (item.paused.length ? ['wait','等待处理'] : ['live','执行中']) :
    (item.status === 'interrupted' ? ['bad','已中断'] : ['ok','已完成']);
  wrap.append(element('span','state ' + badge[0], badge[1]));
  for (const paused of item.paused) {
    const link = element('a','',names[paused] + ' · 查看状态');
    link.href = '#platforms';
    wrap.append(link);
  }
  for (const issue of item.issues) {
    const text = reasons[issue.reason] || issue.reason || '检测异常';
    wrap.append(element('small','failure',names[issue.platform] + ' · ' + text + ' × ' + issue.count));
  }
  return wrap;
}

function tasksTable(items) {
  return table(['客户 / ID','创建时间 / 任务编号','平台','进度','有效次数','状态','结果接收'], items.map(item => {
    const ref = element('div','reference',date(item.createdAt));
    ref.append(element('small','code',item.id));
    return [customer(item), ref, item.platforms.map(id => names[id]).join('、'),
      item.finished + ' / ' + item.total, number(item.valid), state(item),
      item.acknowledged ? '已确认' : item.status === 'running' ? '—' : '未确认'];
  }), '暂无客户检测任务');
}

export function showTasks(tasks, page) {
  const pages = Math.max(1,Math.ceil(tasks.total / 20));
  $('task-total').textContent = '共 ' + number(tasks.total) + ' 个任务';
  $('history').replaceChildren(tasksTable(tasks.items));
  $('pager').hidden = pages === 1 && page === 1;
  $('page').textContent = '第 ' + page + ' / ' + pages + ' 页';
  $('prev').disabled = page <= 1;
  $('next').disabled = page >= pages;
}

export function showOverview(ready, tasks, usage, active) {
  const completed = sum(usage.items, 'total');
  const failed = sum(usage.items, 'failed');
  $('indicators').replaceChildren(
    indicator('可用平台', ready + ' / ' + ids.length, 'platform'),
    indicator('当前客户任务', tasks.running > 1 ? tasks.running + ' 个执行中' : active ? active.finished + ' / ' + active.total : '空闲', 'clock'),
    indicator('今日有效次数', number(sum(usage.items, 'valid')), 'usage', 'positive'),
    indicator('今日未计次', number(failed), 'alert', failed ? 'negative' : ''),
  );
  const rows = ids.map(id => {
    const valid = sum(usage.items.filter(item => item.platform === id), 'valid');
    const n = element('div','count',number(valid) + ' 次');
    const bar = element('progress');
    bar.setAttribute('aria-label', names[id] + ' 有效次数占全部已完成检测的比例');
    bar.max = completed || 1;
    bar.value = valid;
    const row = element('div','usage-row');
    row.append(element('span','',names[id]), bar, n);
    return row;
  });
  $('today').replaceChildren(...rows);
  $('recent').replaceChildren(tasksTable(tasks.items.slice(0, 5)));
}

export function showUsage({customers,items}) {
  accounts = customers;
  customerOptions();

  const valid = sum(items, 'valid');
  const failed = sum(items, 'failed');
  const total = sum(items, 'total');
  $('totals').replaceChildren(
    indicator('已完成检测', number(total), 'tasks'),
    indicator('有效次数', number(valid), 'usage', 'positive'),
    indicator('未计次', number(failed), 'alert', failed ? 'negative' : ''),
    indicator('有效率', total ? (valid * 100 / total).toFixed(1) + '%' : '—', 'check'),
  );
  $('breakdown').replaceChildren(table(
    ['日期','客户 / ID','类型','平台','已完成','有效次数','未计次'],
    items.map(item => [item.day, customer(item), customerKinds[item.kind], platform(item.platform),
      number(item.total), number(item.valid), number(item.failed)]),
    '所选范围内暂无客户用量',
  ));
}
