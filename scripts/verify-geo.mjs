// 仅查询状态和本地数据，不登录或提交问题。
import assert from 'node:assert/strict';

const base = process.argv[2] ?? 'http://gateway';
const operator = process.env.GEO_USERS?.split(',')[0]?.split(':')[1];
const token = process.env.SEED_DEMO === 'true' ? undefined : operator || process.env.GEO_TOKEN;

async function request(path, status = 200, auth = true, credential = token) {
  const response = await fetch(new URL(path, base), {
    signal: AbortSignal.timeout(15000),
    headers: auth && credential ? { Authorization: 'Bearer ' + credential } : {},
    redirect: 'error',
  });
  assert.equal(response.status, status, path + ' 返回 ' + response.status);
  return response;
}

const html = await (await request('/admin/dashboard', 200, false)).text();
assert.match(html, /src="\/admin\//);
const overview = await (await request('/api/geo/overview')).json();
assert.equal(overview.trend.length, 30);
assert.equal(overview.platforms.length, 4);
const own = overview.ranking.find(item => item.brand === overview.brand);
assert.ok(own);
assert.equal(own.total, overview.platforms.reduce((n, p) => n + p.total, 0));
assert.equal(own.mentions, Object.values(overview.sentiment).reduce((n, count) => n + count, 0));
assert.ok(own.first <= own.top3 && own.top3 <= own.top5 && own.top5 <= own.recommended && own.recommended <= own.rate);
const answers = await (await request('/api/geo/answers?page=1')).json();
assert.equal(answers.length, Math.min(own.total, 10));
assert.ok(answers.every(item => typeof item.mentioned === 'boolean'));
if (overview.demo) {
  assert.ok(own.total > 0, '没有演示样本，请检查迁移');
} else {
  await request('/api/geo/overview', 401, false);
  await request('/api/geo/answers', 401, false);
}
const filtered = await (await request('/api/geo/overview?platform=qwen&days=7')).json();
assert.equal(filtered.trend.length, 7);
assert.deepEqual(filtered.platforms.map(p => p.platform), ['qwen']);
await request('/api/geo/overview?days=7&days=30', 400);
await request('/api/geo/answers?page=0', 400);
console.log('总览、原话、筛选和指标一致性检查通过。', overview.demo ? '演示模式' : '真实模式');
if (process.argv.includes('--connected')) {
  assert.ok(operator, '需要配置个人工作区');
  assert.equal(overview.connected, true);
  for (const path of ['/api/geo/runs', '/api/geo/qa/config']) {
    await request(path, 401, false);
    const data = await (await request(path, 200, true, operator)).json();
    if (path.endsWith('/runs')) assert.ok(Array.isArray(data));
    else assert.equal(typeof data.deepseek.configured, 'boolean');
  }
  console.log('个人历史与联问配置接口检查通过。');
}
