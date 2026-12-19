// 发布前后只读公网验收。快照仅记录版本、摘要与同源标识，不保存正文、图片或用户会话。
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const keys = ['about', 'programs', 'team', 'campus', 'day', 'visit', 'admissions'];
const samples = ['hero-classroom', 'learning-blocks', 'creative-hands'];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha = data => createHash('sha256').update(data).digest('hex');
const digest = data => sha(JSON.stringify(data, (_, value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value));
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');
const filled = value => typeof value === 'string' && !!value.trim();
class Failure extends Error {}
function check(ok, reason) { if (!ok) throw new Failure(reason); }

function published(stamp, data, label, demoSite = false) {
  check(filled(stamp) && Number.isFinite(Date.parse(stamp)) && new Date(stamp).toISOString() === stamp,
    label + '缺少有效的发布时间');
  check(demoSite || !/网站演示|演示资料|本页为演示版本|演示内容不作为报名依据|招生简章（演示）|本页用于演示官网发布流程|当前演示页|混龄示例|只作示例/.test(JSON.stringify(data)),
    label + '仍含演示标记');
  return { published: stamp, sha256: digest(data) };
}

async function inspect(origin, initialize, demoSite) {
  async function get(path, allow404 = false) {
    const label = path.split('?')[0].replace(/\/[0-9a-f-]{36}$/, ' 详情');
    const res = await fetch(origin + path, {
      redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15000),
    }).catch(() => { throw new Failure(label + ' 查询失败'); });
    if (allow404 && res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    check(res.status === 200, label + ' 返回 HTTP ' + res.status);
    return res;
  }
  async function json(path, optional = false) {
    const res = await get(path, optional);
    if (!res) return null;
    const data = await res.json();
    check(data && typeof data === 'object' && !Array.isArray(data), '公开接口格式异常');
    return data;
  }
  async function html(path) {
    // 排除 Next 的序列化数据，避免未渲染的正文通过检查。
    const body = (await (await get(path)).text()).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
    check(!/首页暂时无法加载|园所资料暂时无法加载|招生简章暂时无法加载|暂时无法加载动态/.test(body),
      '官网含加载失败提示');
    check((demoSite && !initialize) || !/演示资料|网站演示|\/examples\//.test(body), '官网含演示内容');
    return body;
  }
  const pages = {}, assets = {};
  async function picture(body, id, preset) {
    if (id === 'none') return;
    const example = demoSite && !preset && samples.includes(id);
    const path = example ? '/examples/' + id + '.jpg' :
      id === 'default' && preset ? preset : '/api/images/' + id;
    check(example || path === preset || uuid.test(id), '无效的公开图片引用');
    check(body.includes('src="' + path + '"'), '已发布图片未呈现在页面中');
    const key = sha(path);
    if (assets[key]) return;
    const response = await get(path);
    const bytes = Buffer.from(await response.arrayBuffer());
    const type = response.headers.get('content-type')?.split(';')[0];
    check(example ? type === 'image/jpeg' && bytes.length > 4 && bytes.readUInt16BE(0) === 0xffd8 &&
      bytes.readUInt16BE(bytes.length - 2) === 0xffd9 :
      path === '/icon.svg' ? type === 'image/svg+xml' && bytes.includes('<svg') :
      type === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) + 8 === bytes.length,
    '公开图片格式或长度异常');
    assets[key] = sha(bytes);
  }

  const health = await json('/api/health');
  check(health.status === 'ok' && health.database === 'ok', '官网数据库异常');
  const home = await json('/api/home');
  const book = await json('/api/guide');
  const online = path => json('/api/pages?path=' + encodeURIComponent(path), true);
  const root = await online('/');
  const main = await html('/');
  check(book.pages && typeof book.pages === 'object' && !Array.isArray(book.pages) &&
    Object.keys(book.pages).every(k => keys.includes(k)),
    '未知的栏目结构');
  check(filled(home.name) && filled(home.headline) && (demoSite || home.name !== '示范幼儿园') && Array.isArray(home.questions),
    '首页结构或园名异常');
  if (root) {
    check(root.path === '/' && root.title === home.name, '首页公开版本与园名不一致');
    pages['/'] = published(root.publishedAt, home, '首页', demoSite);
    if (demoSite) {
      check(filled(home.badge) && /演示/.test(home.badge) && main.includes(escape(home.badge)), '首页缺少演示标记');
      const menu = main.match(/<nav\b[^>]*aria-label="主导航"[^>]*>[\s\S]*?<\/nav>/)?.[0];
      check(keys.every(key => menu?.includes('href="/' + key + '"')), '主导航缺少演示栏目');
    } else check(!/演示/.test(home.badge), '首页仍含演示标记');
    check([home.name, home.headline, home.accent, home.footer].filter(filled).every(t => main.includes(escape(t))),
      '首页缺少已发布文案');
    for (const { question, answer } of home.questions) {
      check(filled(question) && filled(answer) && main.includes('<summary>' + escape(question) + '</summary>') &&
        main.includes(escape(answer)), '首页缺少已发布问答');
    }
    if (home.action) {
      check((home.target === '/#questions' && home.questions.length || home.target === '/admissions' && book.pages.admissions) &&
        main.includes('href="' + home.target + '"'), '首页主按钮目标未发布或链接无效');
    }
    await picture(main, home.logo, '/icon.svg');
    await picture(main, home.hero, '/garden.webp');
  } else {
    check(initialize, '首页没有已发布版本，不能把起始内容当成正式官网');
  }

  for (const key of keys) {
    const path = '/' + key;
    const row = await online(path), page = book.pages[key];
    if (demoSite && !initialize) check(row && page, path + ' 缺少已发布演示栏目');
    if (!row && !page) continue;
    check(row && page && row.path === path && row.title === page.title && filled(page.title) &&
      page.updated === row.publishedAt && isDeepStrictEqual(row.body.blocks.map(b => b.text), page.paragraphs),
    path + ' 栏目与公开版本不一致');
    const guide = page.guide;
    check((!demoSite && !guide && key === 'admissions') ||
      (guide?.visible === true && guide.demo === demoSite && Array.isArray(guide.items)),
    path + ' 展示或演示标记不符');
    check(page.paragraphs.length || guide?.items.length, path + ' 公开内容为空');
    pages[path] = published(row.publishedAt, page, path, demoSite);
    const chapter = await html(path);
    if (demoSite) check(chapter.includes(escape(home.badge)), path + ' 详情缺少演示标记');
    const heading = key === 'admissions' ? 'h1' : 'h2';
    const title = escape(page.title);
    check(main.includes('<' + heading + '>' + title + '</' + heading + '>') && main.includes('href="' + path + '"') &&
      chapter.includes('<h1>' + title + '</h1>') && page.paragraphs.every(p => chapter.includes(escape(p))),
    path + ' 首页入口或正文缺失');
    for (const item of guide?.items ?? []) {
      check(filled(item.values.name) && chapter.includes(escape(item.values.name)), path + ' 分组资料缺失');
      await picture(chapter, item.image);
    }
  }

  for (let index = 1; ; index++) {
    const path = '/activities?page=' + index;
    const { articles, more } = await json('/api' + path);
    check(Array.isArray(articles) && typeof more === 'boolean' && (!more || articles.length), '园所动态分页异常');
    const list = await html(path);
    for (const [i, article] of articles.entries()) {
      check(uuid.test(article.id), '无效的动态编号');
      const detail = '/activities/' + article.id;
      const key = '/activities/' + sha(article.id);
      const link = 'href="' + detail + '"';
      check(!pages[key] && list.includes(link) && (index > 1 || i >= 3 || main.includes(link)), '动态重复或缺少入口');
      check(isDeepStrictEqual(article, await json('/api' + detail)), '动态列表和详情不一致');
      pages[key] = published(article.published, article, '园所动态');
      const body = await html(detail);
      check(filled(article.title) && filled(article.summary) && filled(article.body) &&
        body.includes('<h1>' + escape(article.title) + '</h1>') && body.includes(escape(article.summary)) &&
        article.body.split(/\n\s*\n/).every(p => body.includes(escape(p))), '动态详情缺少已发布正文');
      for (const photo of article.photos) await picture(body, photo.id);
    }
    if (!more) break;
  }
  check(!initialize || (!root && !Object.keys(pages).length), '仅完全空站可使用初始化参数');
  return { format: 1, origin: sha(origin), demoSite, pages, assets };
}

async function run([base, mode, file, ...flags]) {
  const initialize = flags.includes('--allow-empty-init');
  const demoSite = flags.includes('--demo-site-only');
  check(base && file && isAbsolute(file) && ['--snapshot', '--verify'].includes(mode) &&
    flags.length === Number(initialize) + Number(demoSite) && (!initialize || mode === '--snapshot'),
  '用法 node scripts/check-site-content.mjs <站点根地址> (--snapshot <快照绝对路径> [--allow-empty-init] | --verify <快照绝对路径>) [--demo-site-only]');
  const site = new URL(base);
  check(site.href === site.origin + '/' &&
    (site.protocol === 'https:' || (site.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]', 'gateway'].includes(site.hostname))),
  '请使用不含凭据和路径的 HTTPS 根地址或隔离测试网关');
  if (mode === '--snapshot') {
    for (let dir = await realpath(dirname(file)); ; dir = dirname(dir)) {
      check(!existsSync(join(dir, '.git')), '请将快照保存到 Git 仓库外的受控目录');
      if (dirname(dir) === dir) break;
    }
  }
  const before = mode === '--verify' ? JSON.parse(await readFile(file, 'utf8')) : null;
  if (mode === '--verify') {
    check(before?.format === 1 && before.origin === sha(site.origin) && before.demoSite === demoSite &&
      before.pages && before.assets &&
      (before.initialize === true
        ? isDeepStrictEqual(before.pages, {}) && isDeepStrictEqual(before.assets, {})
        : before.pages['/']),
    '快照无效、站点地址或演示模式不一致');
  }
  const now = await inspect(site.origin, initialize, demoSite);
  if (!before) {
    await writeFile(file, JSON.stringify(initialize ? { ...now, initialize } : now), { flag: 'wx', mode: 0o600 });
    if (initialize) console.log('已记录空站基线，切换后仍须验证已发布内容。');
  } else if (before.initialize !== true) {
    check(isDeepStrictEqual(before.pages, now.pages), '公开页面、栏目或动态的范围、版本或内容发生变化');
    check(isDeepStrictEqual(before.assets, now.assets), '公开图片内容发生变化');
  }
  console.log((demoSite ? '官网演示模式，' : '') + (before ? '官网内容复核通过' : '官网内容快照已保存') + '，页面及动态 ' +
    Object.keys(now.pages).length + '，图片 ' + Object.keys(now.assets).length);
}

run(process.argv.slice(2)).catch(error => {
  console.error(error instanceof Failure ? error.message : error.code === 'EEXIST'
    ? '快照已存在，请勿覆盖原基线' : '官网内容检查失败，请检查接口格式、快照或文件权限');
  process.exitCode = 1;
});
