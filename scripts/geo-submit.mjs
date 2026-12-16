// 在 collector 容器内手动运行。客户由本机配置确定，同一排期和北京时间日期只受理一次。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';

const { owner, plan, questions, platforms } = JSON.parse(readFileSync(0, 'utf8'));
const customer = process.env.GEO_CUSTOMER_ID;
if (!customer || process.env.GEO_LOCAL_ACCESS !== 'true') throw new Error('未启用本机检测');
if (typeof plan !== 'string' || !plan.trim()) throw new Error('需指定排期名称');
if (owner !== undefined && owner !== 'customer:' + customer) throw new Error('请核对客户，旧个人排期不可直接执行');
const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const id = createHash('sha256').update(JSON.stringify([customer,plan,day])).digest('hex');
const requestId = [id.slice(0,8),id.slice(8,12),'5'+id.slice(13,16),'8'+id.slice(17,20),id.slice(20,32)].join('-');
const port = process.env.WEB_PORT || '8080';
const host = port === '80' ? '127.0.0.1' : '127.0.0.1:' + port;
const result = await new Promise((resolve, reject) => {
  const req = request('http://127.0.0.1:3000/api/geo/runs', {
    method: 'POST', signal: AbortSignal.timeout(75000),
    headers: { host, origin: 'http://' + host, 'Content-Type': 'application/json' },
  }, async response => {
    try {
      if (response.statusCode !== 202) throw new Error('提交未确认，请核对历史，不要自动重发。HTTP ' + response.statusCode);
      response.setEncoding('utf8');
      let text = '';
      for await (const chunk of response) text += chunk;
      resolve(JSON.parse(text));
    } catch (error) { reject(error); }
  });
  req.on('error', reject);
  req.end(JSON.stringify({ requestId, questions, platforms }));
});
console.log('请在工作台核对批次状态', result.id);
