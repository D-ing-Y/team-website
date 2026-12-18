// 使用 Node.js 24 内置 fetch，可从 backend 容器通过标准输入运行。
import assert from 'node:assert/strict';

const args = process.argv.slice(2);
const base = args[0] && !args[0].startsWith('--') ? args.shift() : 'http://gateway';
const mode = args[0] ?? '--published';
// 兼容旧版验收命令中的 --demo，它和 --published 都要求已有公开页面。
assert.ok(args.length <= 1 && ['--published', '--unpublished', '--demo', '--homepage-demo'].includes(mode),
  '用法：node scripts/verify.mjs [网关地址] [--published | --unpublished | --homepage-demo]');
const published = mode !== '--unpublished';
const homepageDemo = mode === '--homepage-demo';

async function request(path, accepted) {
  const res = await fetch(new URL(path, base), { signal: AbortSignal.timeout(15000) });
  assert.ok(accepted.includes(res.status), path + ' 返回 ' + res.status + '，期望 ' + accepted.join('/'));
  console.log(res.status, path);
  return res;
}

const health = await (await request('/api/health', [200])).json();
assert.deepEqual(health, { status: 'ok', database: 'ok' });
await request('/healthz', [200]);
const home = await (await request('/api/home', [200])).json();
assert.ok(home.name && Array.isArray(home.questions));
const book = await (await request('/api/guide', [200])).json();
const sections = ['about', 'programs', 'team', 'campus', 'day', 'visit'];
if (homepageDemo) {
  assert.equal(home.hero, 'default', '缺少首页示例插画，请检查 SEED_DEMO');
  assert.equal(home.questions.length, 3, '首页示例问答不完整');
  for (const key of [...sections, 'admissions']) {
    assert.ok(book.pages[key]?.guide?.demo, '缺少示例栏目 ' + key);
  }
}
for (const key of sections) {
  assert.ok(book.schema[key].groups.length);
  const page = book.pages[key];
  if (!page) continue;
  assert.equal(page.guide.visible, true);
  const html = await (await request('/' + key, [200])).text();
  const title = page.title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#x27;');
  assert.ok(html.includes('<h1>' + title + '</h1>'), key + ' 标题与栏目 API 不一致');
  if (page.guide.demo) assert.ok(html.includes('演示资料'));
}
await request('/api/admin/workspace', [401, 503]);
await request('/preview', [200]);
await request('/garden.webp', [200]);
await request('/api/pages', [400]);
await request('/api/pages?path=invalid', [400]);
const page = await request('/api/pages?path=%2Fadmissions', [published ? 200 : 404]);
let expectedTitle = '暂无公开内容';
if (published) {
  const data = await page.json();
  assert.equal(data.path, '/admissions');
  assert.ok(typeof data.title === 'string' && data.title.trim());
  assert.ok(Number.isFinite(Date.parse(data.publishedAt)));
  assert.ok(data.body.blocks.every(block => block.type === 'paragraph' && typeof block.text === 'string'));
  expectedTitle = data.title.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');
}
for (const path of ['/', '/admissions']) {
  const response = await request(path, published ? [200] : [404, 200]);
  const html = await response.text();
  // Next.js 的 404 响应可能只在页面数据里带提示。200 必须核对实际标题，避免误认备用文案。
  const hasTitle = html.includes('<h1>' + expectedTitle + '</h1>');
  const notFound = response.status === 404 && !/<h1\b/i.test(html) && html.includes(expectedTitle);
  assert.ok(hasTitle || notFound,
    path + (published ? ' 标题与公开 API 不一致' : ' 未显示未发布提示'));
  if (homepageDemo && path === '/') {
    assert.ok(html.includes('src="/garden.webp"'), '首页未展示插画');
    for (const key of sections) {
      assert.ok(html.includes('<h2>' + book.pages[key].title + '</h2>'), '首页缺少栏目 ' + key);
    }
    for (const { question } of home.questions) {
      assert.ok(html.includes('<summary>' + question + '</summary>'), '首页缺少入园问答');
    }
  }
}

const admin = await (await request('/admin/', [200])).text();
assert.ok(admin.includes('官网工作台'));
const script = admin.match(/<script[^>]*src="(\/admin\/[^"]+)"/)?.[1];
assert.ok(script, '缺少管理端脚本');
const asset = await request(script, [200]);
assert.match(asset.headers.get('content-type') || '', /javascript/);
console.log('网关、管理端资源、API、数据库和官网内容检查通过，招生简章' + (published ? '已发布' : '未发布'));
