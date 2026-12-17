// 只通过网关查询本机状态，不登录、不提交问题。
import assert from 'node:assert/strict';
import { get } from 'node:http';

const base = new URL(process.argv[2] ?? 'http://gateway');
assert.ok(['gateway', 'localhost', '127.0.0.1'].includes(base.hostname));
const port = process.env.WEB_PORT || base.port || '8080';
const host = port === '80' ? '127.0.0.1' : '127.0.0.1:' + port;

function request(path, expected = 200, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = get(new URL(path, base), {
      headers: { host, ...headers }, signal: AbortSignal.timeout(70000),
    }, async response => {
      try {
        assert.equal(response.statusCode, expected, path + ' 返回 ' + response.statusCode);
        response.setEncoding('utf8');
        let body = '';
        for await (const chunk of response) body += chunk;
        resolve(body);
      } catch (error) { reject(error); }
    });
    req.once('error', reject);
  });
}
const read = async path => JSON.parse(await request('/api/geo/' + path));

for (const page of ['/admin/dashboard', '/admin/geo']) {
  assert.match(await request(page), /src="\/admin\//);
}
await request('/api/geo/qa/config', 404);
await request('/api/geo/qa/login/doubao', 404);
await request('/api/geo/overview', 403, { host: 'example.invalid' });
await request('/api/geo/settings', 403, { origin: 'https://example.invalid' });
if (process.env.GEO_LOCAL_ACCESS !== 'true' && base.hostname === 'gateway') {
  await request('/api/geo/overview', 403);
  console.log('本机 GEO 访问未启用，接口已拒绝访问。');
  process.exit(0);
}

const overview = await read('overview');
assert.ok(!('operator' in overview || 'demo' in overview || 'connected' in overview));
assert.equal(overview.trend.length, 30);
const supported = ['deepseek', 'doubao', 'qwen', 'yuanbao', 'kimi', 'wenxin'];
assert.deepEqual(overview.platforms.map(p => p.platform), supported);
const own = overview.ranking.find(item => item.brand === overview.brand);
assert.ok(own);
assert.equal(own.total, overview.platforms.reduce((n, p) => n + p.total, 0));
assert.equal(own.mentions, Object.values(overview.sentiment).reduce((n, count) => n + count, 0));
assert.ok(own.first <= own.top3 && own.top3 <= own.top5 && own.top5 <= own.recommended && own.recommended <= own.rate);
const answers = await read('answers?page=1');
assert.equal(answers.length, Math.min(own.total, 10));
assert.ok(answers.every(item => typeof item.mentioned === 'boolean'));
const settings = await read('settings');
assert.ok(Number.isInteger(settings.version) && Array.isArray(settings.questions) && Array.isArray(settings.platforms));
assert.ok(Array.isArray(await read('runs')));
for (const platform of supported) {
  const filtered = await read('overview?platform=' + platform + '&days=7');
  assert.equal(filtered.trend.length, 7);
  assert.deepEqual(filtered.platforms.map(p => p.platform), [platform]);
  const answers = await read('answers?platform=' + platform + '&days=7');
  assert.ok(answers.every(item => item.platform === platform));
}
await request('/api/geo/overview?platform=unknown', 400);
await request('/api/geo/overview?days=7&days=30', 400);
await request('/api/geo/answers?page=0', 400);
await request('/api/geo/runs?owner=demo', 400);
console.log('总览、原话、筛选、设置和历史检查通过。');
if (process.argv.includes('--connected')) {
  const { platforms } = await read('platforms');
  assert.deepEqual(platforms.map(p => p.platform), supported);
  assert.ok(platforms.every(p => Object.keys(p).length === 2 && typeof p.available === 'boolean'));
  console.log('检测服务连接和平台状态检查通过。');
}
