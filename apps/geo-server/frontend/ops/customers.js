import { $, element, button, call, message, toast } from './common.js';
import { customerKinds, openCustomerUsage, table } from './reporting.js';

const editor = $('customer-editor');
const form = $('customer-form');
const config = $('customer-config');
const statuses = {active:['已启用','ok'], paused:['已暂停','wait'], disabled:['已停用','bad']};
const policy = {
  active:'工作台可凭有效凭证提交检测、查询和同步结果。',
  paused:'暂停接收新任务，工作台仍可查询和同步已有结果。',
  disabled:'停用后拒绝所有请求，包括在途任务的结果同步。凭证会保留，重新启用后可继续使用。',
};
let list = [], pending = false;

function row(customer) {
  const {id,name,status,kind,allowedIps,credentialActive,credentialIssuedAt} = customer;
  const identity = element('div','customer',name);
  identity.append(element('small','code',id));
  const [label,tone] = statuses[status];
  const source = element('div','ip-list',allowedIps[0] || '沿用网关');
  if (allowedIps.length > 1) source.append(element('small','', ' 等 ' + allowedIps.length + ' 个地址'));
  const credential = element('div',credentialActive ? '' : 'failure',credentialActive ? '已签发' : '已撤销');
  if (credentialActive && credentialIssuedAt) {
    credential.append(element('small','code',new Date(credentialIssuedAt).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'})));
  }
  const actions = element('div','actions');
  actions.append(button('编辑','plain',() => edit(customer)),
    button(credentialActive ? '换发' : '签发','plain',() => confirmCredential(customer,false)));
  if (credentialActive) actions.append(button('撤销','danger plain',() => confirmCredential(customer,true)));
  actions.append(button('用量','plain',() => openCustomerUsage(customer,list)));
  return [identity,customerKinds[kind],element('span','state ' + tone,label),source,credential,actions];
}

function filter() {
  const search = $('customer-search').value.trim().toLowerCase();
  const kind = $('customer-type').value, state = $('customer-state').value;
  const matches = list.filter(c => (!kind || c.kind === kind) && (!state || c.status === state)
    && (c.id.includes(search) || c.name.toLowerCase().includes(search)));
  $('customer-count').textContent = matches.length === list.length
    ? '共 ' + list.length + ' 个' : '匹配 ' + matches.length + ' / ' + list.length;
  const headings = ['客户 / ID','类型','接入状态','允许来源','服务凭证','操作'];
  const grid = table(headings, matches.map(row), list.length ? '未找到符合条件的客户' : '暂无客户，请先新建客户。');
  for (const cell of grid.querySelectorAll('td')) cell.dataset.heading = headings[cell.cellIndex];
  $('customer-list').replaceChildren(grid);
}

export function showCustomers(customers) {
  list = customers;
  filter();
}
$('customer-search').oninput = $('customer-type').onchange = $('customer-state').onchange = filter;

function display(section, title, subtitle) {
  $('customer-title').textContent = title;
  $('customer-meta').textContent = subtitle;
  for (const id of ['customer-form','credential-confirm','credential-result']) $(id).hidden = id !== section;
  message('customer-error');
  if (!editor.open) editor.showModal();
}

function edit(customer) {
  form.reset();
  $('customer-name').value = customer?.name || '';
  $('customer-kind').value = customer?.kind || 'development';
  $('customer-kind').disabled = !!customer;
  $('customer-status').value = customer?.status || 'active';
  $('customer-status').disabled = !customer;
  $('customer-ips').value = customer?.allowedIps.join('\n') || '';
  $('customer-policy').textContent = policy[$('customer-status').value];
  $('save-customer').textContent = customer ? '保存' : '创建并签发凭证';
  display('customer-form',customer ? '编辑客户' : '新建客户',
    customer ? '客户 ID  ' + customer.id : '创建后客户类型不可更改，系统会自动分配客户 ID。');
  $('customer-name').focus();
  form.onsubmit = event => {
    event.preventDefault();
    const name = $('customer-name').value.trim();
    if (!name || /\p{C}/u.test(name)) return message('customer-error','请填写客户名称，并移除不可见的控制字符。');
    const allowedIps = $('customer-ips').value.split(/[\s,，]+/).filter(Boolean);
    const ipv4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
    if (allowedIps.length > 32 || new Set(allowedIps).size !== allowedIps.length || allowedIps.some(ip => !ipv4.test(ip))) {
      return message('customer-error','请填写最多 32 个不同的 IPv4 地址，每行一个，不带端口或掩码。');
    }
    if (customer) {
      save('customers/' + customer.id,'PUT',{name,allowedIps,version:customer.version,status:$('customer-status').value},'客户设置已更新');
    } else {
      save('customers','POST',{name,allowedIps,kind:$('customer-kind').value});
    }
  };
}
$('customer-status').onchange = event => { $('customer-policy').textContent = policy[event.target.value]; };
$('new-customer').onclick = () => edit();

function confirmCredential(customer, revoke) {
  const action = revoke ? '撤销' : customer.credentialActive ? '换发' : '签发';
  display('credential-confirm',action + '服务凭证',customer.name + ' · ' + customer.id);
  $('credential-warning').textContent = revoke
    ? '旧凭证将立即失效，工作台将无法访问检测服务。重新签发并更新工作台配置后才能恢复连接。'
    : (customer.credentialActive ? '旧凭证将立即失效，请同步更新工作台配置。' : '') +
      '新凭证仅显示一次。客户状态保持' + statuses[customer.status][0] + '。';
  const confirm = $('confirm-credential');
  confirm.className = customer.credentialActive ? 'destructive' : 'primary';
  confirm.textContent = '确认' + action;
  confirm.onclick = () => save('customers/' + customer.id + (revoke ? '/revoke' : '/credentials'),
    'POST',{version:customer.version},revoke ? '凭证已撤销' : '');
  $('credential-confirm').querySelector('.cancel-customer').focus();
}

async function save(path, method, data, success) {
  if (pending) return;
  pending = true;
  const controls = editor.querySelectorAll('button, input, select:enabled, textarea');
  for (const control of controls) control.disabled = true;
  message('customer-error');
  try {
    const response = await call(path,method,data);
    if (!editor.open) return;
    if (success) {
      editor.close();
      toast(success);
    } else {
      const {customer,apiKey} = response;
      display('credential-result','请保存接入配置',customer.name + ' · ' + customerKinds[customer.kind]);
      config.value = 'GEO_CUSTOMER_ID=' + customer.id + '\nGEO_API_KEY=' + apiKey + '\n';
    }
  } catch (error) {
    message('customer-error',error.status && error.status < 500 ? error.message
      : '未能确认操作结果，请关闭并刷新客户列表。若凭证已签发但未保存，请换发。');
  } finally {
    pending = false;
    for (const control of controls) control.disabled = false;
    if (editor.open && config.value) $('download-credential').focus();
  }
}

$('download-credential').onclick = () => {
  if (!config.value) return;
  const link = element('a');
  link.href = URL.createObjectURL(new Blob([config.value],{type:'text/plain;charset=utf-8'}));
  link.download = 'geo.env';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),0);
};

function clearEditor() {
  config.value = '';
  form.reset();
  form.onsubmit = $('confirm-credential').onclick = null;
  $('customer-meta').textContent = '';
}
for (const close of editor.querySelectorAll('#close-customer, .cancel-customer')) close.onclick = () => editor.close();
editor.oncancel = event => { if (pending) event.preventDefault(); };
editor.addEventListener('close',clearEditor);
export function closeCustomerEditor() {
  clearEditor();
  editor.close();
}
window.addEventListener('pagehide',closeCustomerEditor);
