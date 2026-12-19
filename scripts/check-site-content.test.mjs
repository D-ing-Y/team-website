import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const tool = fileURLToPath(new URL('./check-site-content.mjs', import.meta.url));
const name = '虚构小树苗园';
const image = '12345678-1111-2222-3333-444444444444';
const stamp = '2026-01-02T10:00:00.000Z';
const story = id => ({ id, title: '虚构动态', summary: '活动摘要', published: stamp,
  body: '第一段\n\n第二段', photos: [{ id: image }] });
const one = story('abccba12-2222-3333-4444-555555555555');
const two = story('ddccba12-2222-3333-4444-555555555555');
const img = '<img src="/api/images/' + image + '">';
const link = article => '<a href="/activities/' + article.id + '">' + article.title + '</a>';

function fixture({ empty = false, admissions = false, articles = false } = {}) {
  const pages = {};
  const home = { name, headline: '一起长大', action: '', logo: 'default', hero: 'none', questions: [] };
  const routes = {
    '/api/health': { status: 'ok', database: 'ok' },
    '/api/home': home,
    '/api/guide': { pages },
    '/': '<header>' + name + '<img src="/icon.svg"></header>一起长大',
    '/icon.svg': '<svg/>',
    '/api/activities?page=1': { articles: [], more: false },
    '/activities?page=1': '<h1>园所动态</h1>',
  };
  if (empty) return routes;
  const page = (path, title, paragraphs) => ({ title, path, publishedAt: stamp,
    body: { blocks: paragraphs.map(text => ({ type: 'paragraph', text })) } });
  routes['/api/pages?path=%2F'] = page('/', name, []);
  pages.about = { title: '园所介绍', updated: stamp, paragraphs: ['介绍内容'], guide: {
    visible: true, demo: false, items: [{ values: { name: '虚构班级' }, image }],
  } };
  routes['/api/pages?path=%2Fabout'] = page('/about', '园所介绍', ['介绍内容']);
  routes['/'] += '<h2>园所介绍</h2><a href="/about">查看</a>';
  routes['/about'] = '<h1>园所介绍</h1>介绍内容<h3>虚构班级</h3>' + img;
  routes['/api/images/' + image] = Buffer.from('RIFF\x08\x00\x00\x00WEBPbody', 'binary');
  if (admissions) {
    home.action = '查看简章';
    home.target = '/admissions';
    pages.admissions = { title: '招生简章', updated: stamp, paragraphs: ['虚构内容'] };
    routes['/api/pages?path=%2Fadmissions'] = page('/admissions', '招生简章', ['虚构内容']);
    routes['/admissions'] = '<h1>招生简章</h1><p>虚构内容</p>';
    routes['/'] += '<a href="/admissions">查看简章</a>' + routes['/admissions'];
  }
  if (articles) {
    routes['/'] += link(one);
    for (const [i, article] of [one, two].entries()) {
      routes['/api/activities?page=' + (i+1)] = { articles: [article], more: !i };
      routes['/activities?page=' + (i+1)] = link(article);
      routes['/api/activities/' + article.id] = structuredClone(article);
      routes['/activities/' + article.id] = '<h1>虚构动态</h1>活动摘要<p>第一段</p><p>第二段</p>' + img;
    }
  }
  return routes;
}

function demoFixture() {
  const routes = fixture({ admissions: true });
  const home = routes['/api/home'];
  home.badge = '网站演示';
  home.hero = 'default';
  const hero = '/garden.webp';
  routes[hero] = routes['/api/images/' + image];
  const keys = ['about', 'programs', 'team', 'campus', 'day', 'visit', 'admissions'];
  const menu = keys.map(key => '<a href="/' + key + '">' + key + '</a>').join('');
  routes['/'] += '<nav aria-label="主导航">' + menu + '</nav>' + home.badge + '<img src="' + hero + '">';
  for (const [i, key] of keys.entries()) {
    const title = key + '栏目';
    const sample = ['hero-classroom', 'learning-blocks', 'creative-hands'][i];
    const path = '/examples/' + sample + '.jpg';
    if (sample) routes[path] = Buffer.from([255, 216, 1, 2, 255, 217]);
    const heading = key === 'admissions' ? 'h1' : 'h2';
    routes['/'] += '<' + heading + '>' + title + '</' + heading + '>';
    routes['/api/pages?path=%2F' + key] = { path: '/' + key, title, publishedAt: stamp, body: { blocks: [] } };
    routes['/api/guide'].pages[key] = { title, updated: stamp, paragraphs: [], guide: { demo: true, visible: true,
      items: [{ values: { name: '虚构栏目内容' }, image: sample || 'none' }] } };
    routes['/' + key] = home.badge + '<h1>' + title + '</h1>演示资料 虚构栏目内容' +
      (sample ? '<img src="' + path + '">' : '');
  }
  return routes;
}

async function setup(t, routes) {
  const dir = await mkdtemp(join(tmpdir(), 'site-content-'));
  const file = join(dir, 'baseline.json');
  const server = createServer((req, res) => {
    assert.equal(req.method, 'GET');
    assert.ok(!req.headers.cookie && !req.headers.authorization);
    assert.doesNotMatch(req.url, /\/(geo|ops|admin)\//);
    const data = routes[req.url];
    if (!data) return res.writeHead(404).end();
    if (typeof data === 'number') return res.writeHead(data, { Location: '/' }).end();
    if (Buffer.isBuffer(data)) {
      const type = req.url.endsWith('.jpg') ? 'image/jpeg' : 'image/webp';
      return res.writeHead(200, { 'Content-Type': type }).end(data);
    }
    if (typeof data === 'string') {
      const type = req.url.endsWith('.svg') ? 'image/svg+xml' : 'text/html';
      return res.writeHead(200, { 'Content-Type': type }).end(data);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  async function run(mode, error, ...flags) {
    const result = await promisify(execFile)(process.execPath, [tool, base, mode, file, ...flags])
      .catch(failure => failure);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp([name, image, one.id, two.id].join('|')));
    if (error) {
      assert.equal(result.code, 1);
      assert.match(result.stderr, error);
    } else assert.equal(result.stderr, '');
  }
  return { run, file };
}

test('无招生简章也可发布，私有快照不含正文和公开编号且不允许覆盖', async t => {
  const { run, file } = await setup(t, fixture());
  await run('--snapshot');
  await run('--verify');
  const data = await readFile(file, 'utf8');
  assert.doesNotMatch(data, new RegExp([name, image, '介绍内容', '虚构班级'].join('|')));
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  await run('--snapshot', /快照已存在/);
  await writeFile(file, JSON.stringify({ ...JSON.parse(data), pages: {} }));
  await run('--verify', /无效/);
  await writeFile(file, JSON.stringify({ ...JSON.parse(data), initialize: true }));
  await run('--verify', /无效/);
});

test('空站必须主动声明，仅允许发布前空，发布后必须存在正式首页', async t => {
  const routes = fixture({ empty: true });
  const { run } = await setup(t, routes);
  await run('--snapshot', /没有已发布版本/);
  await run('--snapshot', null, '--allow-empty-init');
  await run('--verify', /没有已发布版本/);
  await run('--verify', /用法/, '--allow-empty-init');
  Object.assign(routes, fixture());
  await run('--verify');
});

test('拒绝把已发布站点登记为空站、拒绝演示和假成功', async t => {
  const routes = fixture();
  const { run } = await setup(t, routes);
  await run('--snapshot', /仅完全空站/, '--allow-empty-init');
  routes['/api/guide'].pages.about.guide.demo = true;
  await run('--snapshot', /演示/);
  routes['/api/guide'].pages.about.guide.demo = false;
  routes['/api/home'].badge = '网站演示';
  await run('--snapshot', /演示/);
  routes['/api/home'].badge = '';
  routes['/api/home'].action = '查看简章';
  routes['/api/home'].target = '/admissions';
  await run('--snapshot', /主按钮/);
  routes['/api/home'].action = '';
  routes['/about'] = '<script><h1>园所介绍</h1>介绍内容</script>';
  await run('--snapshot', /正文缺失/);
});

test('内容、版本、栏目消失和图片损坏均阻断切换', async t => {
  const routes = fixture({ admissions: true });
  const { run } = await setup(t, routes);
  await run('--snapshot');
  await run('--verify');
  const key = '/api/images/' + image;
  routes[key] = 302;
  await run('--verify', /302/);
  routes[key] = Buffer.from('broken');
  await run('--verify', /图片格式/);
  routes[key] = Buffer.from('RIFF\x08\x00\x00\x00WEBPtest', 'binary');
  await run('--verify', /图片内容/);
  Object.assign(routes, fixture({ admissions: true }));
  routes['/api/home'].description = '变化';
  await run('--verify', /发生变化/);
  delete routes['/api/home'].description;
  routes['/api/pages?path=%2F'].publishedAt = '2026-01-05T01:00:00.000Z';
  await run('--verify', /发生变化/);
  routes['/api/pages?path=%2F'].publishedAt = stamp;
  delete routes['/api/guide'].pages.about;
  await run('--verify', /版本不一致/);
  delete routes['/api/pages?path=%2Fabout'];
  await run('--verify', /发生变化/);
});

test('核验首页问答和真实发布标志，不接受演示招生种子或问题缺失', async t => {
  const routes = fixture({ admissions: true });
  const home = routes['/api/home'];
  home.target = '/#questions';
  home.questions.push({ question: '虚构问题？', answer: '虚构答复。' });
  const { run } = await setup(t, routes);
  await run('--snapshot', /问答/);
  routes['/'] += '<a href="/#questions">问答</a><summary>虚构问题？</summary><p>虚构答复。</p>';
  const admissions = routes['/api/guide'].pages.admissions;
  const row = routes['/api/pages?path=%2Fadmissions'];
  admissions.title = row.title = '招生简章（演示）';
  await run('--snapshot', /演示/);
  admissions.title = row.title = '招生简章';
  await run('--snapshot');
  await run('--verify');
  delete routes['/api/pages?path=%2F'];
  await run('--verify', /没有已发布版本/);
});

test('校验全部动态分页、引用、详情和图片', async t => {
  const routes = fixture({ articles: true });
  const { run, file } = await setup(t, routes);
  await run('--snapshot');
  await run('--verify');
  assert.doesNotMatch(await readFile(file, 'utf8'), new RegExp([two.id, '活动摘要'].join('|')));
  routes['/api/activities/' + two.id].body = '不一致';
  await run('--verify', /列表和详情/);
  routes['/api/activities/' + two.id].body = two.body;
  routes['/activities/' + two.id] = routes['/activities/' + two.id].replace(img, '');
  await run('--verify', /图片未呈现/);
  routes['/api/activities?page=1'].more = false;
  await run('--verify', /发生变化/);
});

test('官网演示必须显式启用，要求持久发布、标记齐全、导航与示例图片完整', async t => {
  const routes = demoFixture();
  const { run } = await setup(t, routes);
  const demo = '--demo-site-only';
  await run('--snapshot', /演示/);
  await run('--snapshot', null, demo);
  await run('--verify', null, demo);
  await run('--verify', /模式不一致/);
  routes['/examples/creative-hands.jpg'] = Buffer.from([1, 2, 3, 4, 5]);
  await run('--verify', /图片格式/, demo);
  routes['/examples/creative-hands.jpg'] = Buffer.from([255, 216, 9, 2, 255, 217]);
  await run('--verify', /图片内容/, demo);
  Object.assign(routes, demoFixture());
  routes['/api/guide'].pages.team.guide.demo = false;
  await run('--verify', /演示标记/, demo);
  routes['/api/guide'].pages.team.guide.demo = true;
  delete routes['/api/pages?path=%2Fabout'];
  await run('--verify', /缺少已发布/, demo);
  Object.assign(routes, demoFixture());
  routes['/'] = routes['/'].replace('href="/team"', '');
  await run('--verify', /主导航/, demo);
  routes['/api/home'].badge = '';
  await run('--verify', /演示标记/, demo);
});

test('演示空站首次上线后仍要求首页、招生和全部六栏真实发布', async t => {
  const routes = fixture({ empty: true });
  const { run } = await setup(t, routes);
  const demo = '--demo-site-only';
  await run('--snapshot', null, demo, '--allow-empty-init');
  await run('--verify', /没有已发布/, demo);
  Object.assign(routes, demoFixture());
  await run('--verify', null, demo);
  delete routes['/api/pages?path=%2Fadmissions'];
  delete routes['/api/guide'].pages.admissions;
  routes['/api/home'].action = '';
  await run('--verify', /缺少已发布/, demo);
});
