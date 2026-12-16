// 可选定时任务入口。只允许调用本容器的受保护提交接口。相同日期和排期只受理一次。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { owner, plan, questions, platforms } = JSON.parse(readFileSync(0, 'utf8'));
if (typeof plan !== 'string' || !plan.trim() || typeof owner !== 'string') throw new Error('需指定排期和账号归属');
const credential = (process.env.GEO_USERS || '').split(',').find(s => s.split(':')[0] === owner);
if (!credential) throw new Error('工作区未授权');
const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const id = createHash('sha256').update(JSON.stringify([owner,plan,day])).digest('hex');
const requestId = [id.slice(0,8),id.slice(8,12),'5'+id.slice(13,16),'8'+id.slice(17,20),id.slice(20,32)].join('-');
const result = await fetch('http://127.0.0.1:3000/api/geo/runs', {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(75000),
  headers: { Authorization: 'Bearer ' + credential.split(':')[1], 'Content-Type': 'application/json' },
  body: JSON.stringify({ requestId, questions, platforms }),
});
if (result.status !== 202) throw new Error('提交未确认，请核对历史，不要自动重发。HTTP ' + result.status);
console.log('请在工作台核对批次状态', (await result.json()).id);
