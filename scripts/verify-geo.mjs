// 经本地网关检查登录边界。仅在显式传入主管理员密码时查询数据，永不提交问题。
import assert from 'node:assert/strict';

const base = new URL(process.argv[2] ?? 'http://gateway');
assert.ok(['gateway', 'localhost', '127.0.0.1'].includes(base.hostname));
assert.ok(['http:', 'https:'].includes(base.protocol));
let cookie = '';
async function request(path, expected = 200, method = 'GET', body) {
  const response = await fetch(base.origin + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(70000),
    headers: { origin: base.origin, cookie, 'X-Site-Editor': '1', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(response.status, expected, method + ' ' + path + ' 返回 ' + response.status);
  if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
  return response.text();
}
const read = async path => JSON.parse(await request('/api/geo/' + path));

for (const page of ['/admin/dashboard', '/admin/mentions', '/admin/brands', '/admin/geo']) {
  assert.match(await request(page), /src="\/admin\//);
}
await request('/api/geo/qa/config', 404);
await request('/api/geo/qa/login/doubao', 404);
for (const path of ['session', 'overview', 'mentions', 'brands', 'settings', 'platforms', 'runs']) await request('/api/geo/' + path, 401);
console.log('GEO 工作台入口可达，已拒绝匿名访问。');
const connected = process.argv.includes('--connected');
const username = process.env.SITE_ADMIN_USERNAME || 'admin';
const password = process.env.SITE_ADMIN_PASSWORD;
if (!password) {
  if (connected) throw new Error('检查平台连接时请临时传入 SITE_ADMIN_PASSWORD');
  process.exit(0);
}

await request('/api/admin/session', 200, 'POST', { username, password });
try {
  assert.equal((await read('session')).username.toLowerCase(), username.trim().toLowerCase());
  await verify();
} finally {
  await request('/api/admin/session', 204, 'DELETE');
}

async function verify() {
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
  const comparison = await read('brands');
  assert.equal(comparison.total, own.total);
  assert.equal(comparison.ranking[0].brand, own.brand);
  assert.deepEqual(comparison.ranking[0].platforms, overview.platforms);
  assert.equal(comparison.ranking.length, overview.ranking.length);
  assert.equal(comparison.trend.reduce((n, day) => n + day.total, 0), own.total);
  comparison.ranking.forEach((row, i) => {
    const j = overview.ranking.findIndex(r => r.brand === row.brand);
    assert.ok(j >= 0);
    for (const metric of ['total', 'mentions', 'rate', 'first', 'top3', 'top5']) {
      assert.equal(row[metric], overview.ranking[j][metric]);
    }
    assert.deepEqual(comparison.trend.map(d => d.rates[i]), overview.trend.map(d => d.rates[j]));
  });
  const pair = await read('brands?days=7&platforms=qwen,doubao');
  assert.equal(pair.trend.length, 7);
  assert.deepEqual(pair.ranking[0].platforms.map(p => p.platform), ['doubao', 'qwen']);
  assert.equal(pair.total, pair.ranking[0].platforms.reduce((n, p) => n + p.total, 0));
  for (const invalid of ['platforms=kimi,kimi', 'platforms=unknown', 'platform=kimi', 'days=8', 'owner=other']) {
    await request('/api/geo/brands?' + invalid, 400);
  }
  const report = await read('mentions');
  assert.equal(report.brand, overview.brand);
  assert.equal(report.rows.length, overview.questions);
  assert.equal(report.summary.total, own.total);
  assert.equal(report.summary.mentions, own.mentions);
  assert.deepEqual(report.platforms, overview.platforms);
  for (const series of Object.values(report.trends)) {
    assert.equal(series.reduce((sum, point) => sum + point.total, 0), own.total);
    assert.equal(series.reduce((sum, point) => sum + point.mentions, 0), own.mentions);
  }
  if (report.rows.length) {
    const row = report.rows[0];
    const question = report.options.find(o => o.id === row.id).question;
    const selected = row.platforms.find(p => p.total > 0);
    const query = '?questionId=' + row.id + '&platforms=' + selected.platform;
    const detail = await read('mentions' + query);
    assert.equal(detail.rows.length, 1);
    assert.equal(detail.summary.total, selected.total);
    const samples = await read('answers' + query);
    assert.equal(samples.length, Math.min(10, selected.total));
    assert.ok(samples.every(item => item.question === question && item.platform === selected.platform));
  }
  await request('/api/geo/mentions?platforms=kimi,kimi', 400);
  await request('/api/geo/mentions?customer_id=other', 400);
  await request('/api/geo/answers?questionId=bad', 400);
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
  console.log('总览、品牌对比、提及率、原话、筛选、设置和历史检查通过。');
  if (connected) {
    const { platforms } = await read('platforms');
    assert.deepEqual(platforms.map(p => p.platform), supported);
    assert.ok(platforms.every(p => Object.keys(p).length === 2 && typeof p.available === 'boolean'));
    console.log('检测服务连接和平台状态检查通过。');
  }
}
