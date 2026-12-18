// 在 backend 容器内手动运行，单次传入主管理员凭据。客户由本机配置确定，同一排期和北京时间日期只受理一次。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { owner, plan, questions, platforms } = JSON.parse(readFileSync(0, 'utf8'));
const customer = process.env.GEO_CUSTOMER_ID;
if (!customer) throw new Error('未配置工作台客户');
if (typeof plan !== 'string' || !plan.trim()) throw new Error('需指定排期名称');
if (owner !== undefined && owner !== 'customer:' + customer) throw new Error('请核对客户，旧个人排期不可直接执行');
const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const id = createHash('sha256').update(JSON.stringify([customer,plan,day])).digest('hex');
const requestId = [id.slice(0,8),id.slice(8,12),'5'+id.slice(13,16),'8'+id.slice(17,20),id.slice(20,32)].join('-');

const username = process.env.SITE_ADMIN_USERNAME || 'admin';
const password = process.env.SITE_ADMIN_PASSWORD;
if (!password) throw new Error('请临时传入 SITE_ADMIN_PASSWORD');
const origin = 'http://gateway';
const headers = { origin, 'Content-Type': 'application/json', 'X-Site-Editor': '1' };
const send = (path, method, data) => fetch(origin + path, {
  method, headers, redirect:'error', signal: AbortSignal.timeout(75000), body: JSON.stringify(data),
});
const login = await send('/api/admin/session', 'POST', { username, password });
if (!login.ok || !login.headers.has('set-cookie')) throw new Error('工作台登录未成功，未提交检测');
headers.cookie = login.headers.get('set-cookie').split(';')[0];
try {
  const response = await send('/api/geo/runs', 'POST', { requestId, questions, platforms });
  if (response.status !== 202) throw new Error('提交未确认，请核对历史，不要自动重发。HTTP ' + response.status);
  console.log('请在工作台核对批次状态', (await response.json()).id);
} finally {
  const logout = await send('/api/admin/session', 'DELETE');
  if (logout.status !== 204) console.warn('未能确认工作台退出，请核对状态。');
}
