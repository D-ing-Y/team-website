// 只在独立的演示卷执行，会新增虚构版本和测试图片。不要在共享站运行。
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { Client } from 'pg';

assert.equal(process.argv[2], '--isolated', '请在独立的测试项目中运行，并指定 --isolated');
assert.equal(process.env.SEED_DEMO, 'true');
import { randomBytes } from 'node:crypto';
import { invite, isCurrent, loginId, loginName, provisionOwner, setPassword, temporaryUntil, verify } from './dist/accounts.js';
const password = () => randomBytes(18).toString('hex');
const origin = 'http://gateway';
const tag = '联调' + Date.now().toString().slice(-6);
let cookie;

async function call(path, status, method = 'GET', data, from = origin) {
  const form = data instanceof FormData;
  const res = await fetch(origin + path, {
    method, headers: {
      origin: from, 'X-Site-Editor': '1', ...(cookie ? { cookie } : {}),
      ...(!form && data ? { 'content-type': 'application/json' } : {}),
    },
    body: form ? data : JSON.stringify(data), signal: AbortSignal.timeout(15000),
  });
  assert.equal(res.status, status, `${method} ${path} 预期 ${status}，实际 ${res.status}`);
  if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
  if (res.headers.get('content-type')?.includes('application/json')) return res.json();
  return res;
}

const admin = '/api/admin/';
const workspace = () => call(admin + 'workspace', 200);
const home = () => call('/api/home', 200);
const save = (key, doc, value, publish, code = 200) => call(admin + 'pages/' + key, code, 'PUT',
  { base: doc.version, live: doc.live, value, publish });

await call(admin + 'workspace', 401);
const owner = { username: 'admin', password: password() };
const authStarted = Date.now();
await call(admin + 'session', 401, 'POST', { password: 'wrong' });
// 只初始化全新测试卷。已建立管理员时拒绝覆盖原账户。
const setup = { ...owner, ...invite('admin', false) };
await call(admin + 'activate', 200, 'POST', setup);
await call(admin + 'activate', 400, 'POST', setup);
await call(admin + 'session', 200, 'POST', { ...owner, username: ' Admin ' });
assert.equal((await workspace()).canManageAccounts, true);
assert.equal((await call('/api/geo/session', 200)).username, 'admin');
const ownerCookie = cookie;
const second = { username: 'test-editor', password: password() };
await call(admin + 'accounts', 403, 'POST', { username: second.username, action: 'invite' });
// Recreate the credential states of an old installation in the disposable account volume.
const invited = invite(second.username, false);
await call(admin + 'accounts', 403, 'POST', { username: second.username, action: 'reset' });
cookie = '';
await call(admin + 'activate', 403, 'POST', { ...second, token: invited.token });
await setPassword(second.username, second.password, invited);
await call(admin + 'session', 401, 'POST', { ...second, password: password() });
const denied = await call(admin + 'session', 403, 'POST', { ...second, username: second.username.toUpperCase() });
assert.match(denied.message, /信息科管理员/);
await call(admin + 'workspace', 401);
await call('/api/geo/session', 401);
cookie = ownerCookie;
await call(admin + 'accounts', 200, 'POST', { username: second.username, action: 'disable' });
assert.equal((await call(admin + 'accounts', 200)).find(a => a.username === second.username).state, 'disabled');
assert.equal(await verify(second.username, second.password, ''), null);
const nextPassword = password();
await call(admin + 'password', 200, 'PUT', { current: owner.password, password: nextPassword });
const renewed = cookie;
cookie = ownerCookie;
await call(admin + 'workspace', 401);
await call('/api/geo/session', 401);
cookie = renewed;
await call('/api/geo/session', 200);
console.log('管理员初始化、双工作台会话、旧编辑账号拒绝、邀请关闭、改密与停用通过');
const before = await workspace();
await call(admin + 'pages/home', 403, 'PUT', {}, 'https://invalid.example');
await call(admin + 'pages/home', 403, 'PUT', {}, 'null');
await call(admin + 'pages/private', 400, 'PUT', {});
console.log('会话、来源和页面白名单通过');

function file(data, permission = '虚构授权') {
  const body = new FormData();
  body.append('file', new Blob([data], { type: 'image/png' }), 'demo.png');
  body.append('title', '测试色块');
  body.append('permission', permission);
  return body;
}
const pixels = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#482' } }).png().toBuffer();
await call(admin + 'images', 400, 'POST', file('not a picture'));
await call(admin + 'images', 400, 'POST', file(pixels, ''));
const img = await call(admin + 'images', 201, 'POST', file(pixels));
const publicUrl = '/api/images/' + img.id;
const privateUrl = admin + 'images/' + img.id;
assert.equal((await call(privateUrl, 200)).headers.get('content-type'), 'image/webp');
await call(publicUrl, 404);
const guide = () => call('/api/guide', 200);
const demo = await guide();
assert.equal(Object.keys(demo.pages).length, 7);
assert.equal(demo.pages.programs.guide.items.filter(x => x.kind === 'domain').length, 5);
const room = { kind: 'room', values: { name: '测试教室', text: tag }, image: img.id, alt: '测试图片' };
const campus = { title: '测试园区', paragraphs: ['展览'], guide: { visible: true, demo: false,
  items: [room, { ...room, values: { name: '同图复用' } }] } };
const link = { ...room, kind: 'tour', values: { name: '测试', link: 'javascript:alert(1)' } };
await save('visit', before.visit, { ...campus, guide: { ...campus.guide, items: [link] } }, true, 400);
await save('team', before.team, campus, true, 400);
const staged = await save('campus', before.campus, campus, false);
assert.deepEqual((await guide()).pages.campus, demo.pages.campus);
await call(publicUrl, 404);
await save('campus', before.campus, campus, true, 409);
const shown = await save('campus', staged, campus, true);
assert.equal(shown.version, staged.version);
assert.deepEqual((await guide()).pages.campus.guide, campus.guide);
assert.ok((await (await call('/campus', 200)).text()).includes(tag));
assert.ok(!JSON.stringify(await call('/api/pages?path=%2Fcampus', 200)).includes(img.id));
await call(publicUrl, 200);
const hide = { ...campus, guide: { ...campus.guide, visible: false } };
const concealed = await save('campus', shown, hide, true);
assert.equal((await guide()).pages.campus, undefined);
await call('/api/pages?path=/campus', 404);
const removed = await fetch(origin + '/campus');
assert.ok([200, 404].includes(removed.status));
assert.ok(!(await removed.text()).includes(tag));
assert.ok(!(await (await call('/', 200)).text()).includes('href="/campus"'));
await call(publicUrl, 404);
assert.equal((await workspace()).campus.value.guide.visible, false);
console.log('栏目字段校验、草稿隔离、旧稿冲突、同图复用和隐藏页面通过');
const old = await home();
const value = { ...before.home.value, name: tag, hero: img.id, logo: img.id, badge: '演示',
  questions: [{ question: '这是新问题吗？', answer: '<b>纯文本</b>' }] };
await save('home', before.home, { ...value, target: 'javascript:void(0)' }, true, 400);
const draft = await save('home', before.home, value, false);
assert.deepEqual(await home(), old);
await call(publicUrl, 404);
await save('home', before.home, value, true, 409);
const online = await save('home', draft, value, true);
assert.equal(online.version, draft.version);
assert.equal(online.live, draft.version);
assert.deepEqual(await home(), value);
await call(publicUrl, 200);
assert.ok(!JSON.stringify(await call('/api/pages?path=%2F', 200)).includes(img.id));
console.log('图片校验、草稿隔离、过期编辑拦截、发布和复用图片通过');

const admissions = { title: '招生' + tag, paragraphs: ['示例一', '<script>示例二</script>', '示例三'] };
const oldBulletin = await call('/api/pages?path=/admissions', 200);
const saved = await save('admissions', before.admissions, admissions, false);
assert.deepEqual(await call('/api/pages?path=/admissions', 200), oldBulletin);
await save('admissions', saved, admissions, true);
const bulletin = await call('/api/pages?path=/admissions', 200);
assert.deepEqual(bulletin.body.blocks.map(x => x.text), admissions.paragraphs);
for (const path of ['/', '/admissions']) {
  const html = await (await call(path, 200)).text();
  assert.ok(html.includes('<h1>' + admissions.title + '</h1>'));
  assert.ok(html.includes('&lt;script&gt;示例二&lt;/script&gt;'));
  assert.equal(html.includes('示例三'), path === '/admissions');
  assert.ok(html.includes(tag));
}
const enriched = { ...admissions, guide: { visible: true, demo: false, items: [
  { kind: 'step', values: { name: '入园联调步骤' }, image: 'none', alt: '' },
] } };
const access = await save('admissions', (await workspace()).admissions, enriched, true);
assert.ok((await (await call('/admissions', 200)).text()).includes('入园联调步骤'));
assert.deepEqual((await call('/api/pages?path=/admissions', 200)).body, bulletin.body);
await save('admissions', access, admissions, true, 409);
await save('admissions', access, { ...enriched, paragraphs: [] }, true, 400);
const intake = { kind: 'intake', values: { name: '分组招生演示班', age: '测试年龄' }, image: 'none', alt: '' };
await save('admissions', access, { ...enriched, paragraphs: [], guide: { ...enriched.guide, items: [intake] } }, true);
for (const path of ['/', '/admissions']) {
  assert.ok((await (await call(path, 200)).text()).includes('分组招生演示班'));
}
const reopened = await save('campus', concealed, campus, true);
const hiddenAgain = await save('campus', reopened, hide, true);
await call(publicUrl, 200); // 首页仍在用这张图片
await save('campus', hiddenAgain, campus, true);
await call(privateUrl, 204, 'DELETE');
await call(publicUrl, 404);
assert.ok((await guide()).pages.campus.guide.items.every(x => x.image === 'none'));
await call(privateUrl, 404);
assert.equal((await home()).hero, 'none');
await save('home', online, value, true, 400);
const restored = await save('home', online, { ...old, hero: 'default', logo: 'default' }, true);
assert.equal(restored.version, online.version + 1);
// 模拟未来的稿件格式。旧工作台不得丢字段，其他栏目仍能正常编辑。
const db = new Client({ user: 'website_editor', password: process.env.EDITOR_DB_PASSWORD });
await db.connect();
try {
  await db.query(`WITH page AS (INSERT INTO web.page(path,page_type) VALUES('/team','page') RETURNING id)
    INSERT INTO content.revision(page_id,version_no,title,body,author_id)
    SELECT page.id,1,'仅测试未知版本','{"blocks":[{"type":"future"}]}',m.id
    FROM page CROSS JOIN core.member m WHERE m.auth_subject='site:editor'`);
} finally { await db.end(); }
const protectedBook = await workspace();
assert.ok(protectedBook.team.unavailable);
assert.equal(protectedBook.home.version, restored.version);
await save('team', before.team, before.team.value, true, 409);
console.log('简章纯文字与分组兼容、跨栏目图片复用、未知版本保护通过');
const oldCookie = cookie;
await call(admin + 'session', 204, 'DELETE');
cookie = oldCookie;
await call(admin + 'workspace', 401);
console.log('简章双页联动、转义、撤回、恢复与退出通过');

// 仅在本脚本刚初始化的隔离环境中验证交接。地址均取自文档示例网段。
const local = '192.0.2.10', other = '192.0.2.11';
const alias = 'PreviewOwner';
const temporary = password().slice(0, 8);
const pending = invite('admin', true);
await assert.rejects(provisionOwner(second.username, temporary, local, pending.token));
await assert.rejects(provisionOwner(alias, temporary, local, 'invalid'));
await provisionOwner(alias, temporary, local, pending.token);
await assert.rejects(provisionOwner(alias, temporary, local, pending.token));
assert.equal(loginId('admin'), '');
assert.equal(loginId(alias.toLowerCase()), 'admin');
assert.equal(loginName('admin'), alias);
assert.equal(await verify('admin', temporary, other), null);
assert.equal(await verify('admin', temporary, ''), null);
const fingerprint = await verify('admin', temporary, local);
assert.ok(fingerprint);
assert.ok(!isCurrent('admin', fingerprint, other));
const now = Date.now;
try {
  Date.now = () => Date.parse(temporaryUntil('admin')) + 1000;
  assert.ok(!isCurrent('admin', fingerprint, local));
} finally { Date.now = now; }
const proof = { fingerprint, peer: local };
await assert.rejects(setPassword('admin', temporary, proof));
const permanent = password();
await setPassword('admin', permanent, proof);
assert.ok(!isCurrent('admin', fingerprint, local));
assert.equal(temporaryUntil('admin'), null);
assert.equal(await verify('admin', temporary, local), null);
assert.ok(await verify('admin', permanent, other));
// The tenth authentication request needs one slot to refill (10 per minute, burst 8).
const remaining = authStarted + 6300 - Date.now();
if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
await call(admin + 'session', 401, 'POST', { username: 'admin', password: permanent });
await call(admin + 'session', 200, 'POST', { username: alias, password: permanent });
assert.equal((await workspace()).username, alias);
assert.equal((await call('/api/geo/session', 200)).username, alias);
for (const name of ['admin', alias.toUpperCase()]) {
  await call(admin + 'accounts', 400, 'POST', { username: name, action: 'disable' });
}
await call(admin + 'session', 204, 'DELETE');
console.log('主管理员改名、临时密码来源和期限、改密解除限制与旧登录失效通过');
