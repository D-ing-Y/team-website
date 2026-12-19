// Run first on the isolated test customer. No published ports or external platforms.
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

assert.equal(process.env.PGDATABASE, 'geo_test_check');
// Resolve only this browser's local workbench address through the Docker gateway.
const browser = await chromium.launch({ channel:'chromium', args:['--host-resolver-rules=MAP localhost:8082 gateway:80'] });
try {
  const page = await browser.newPage({ locale:'zh-CN' });
  page.setDefaultTimeout(15_000);
  const errors = [], submissions = [];
  page.on('pageerror', error => errors.push(error.name));
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (request.method() === 'POST' && pathname === '/api/geo/runs') submissions.push(request.postDataJSON());
    if (/^\/(ops|v2|site|api\/geo\/qa)\//.test(pathname)) errors.push('unexpected maintenance request');
  });
  const button = name => page.getByRole('button', { name }).click();
  const text = value => page.getByText(value).first().waitFor();
  const options = ['豆包', '千问', '腾讯元宝', 'Kimi', '百度文心'].map(name => page.getByRole('checkbox', { name }));
  const questions = ['虚构问题甲', '虚构展板乙'];
  const checkPrivacy = async () => assert.doesNotMatch(await page.locator('body').innerText(),
    /登录|令牌|验证码|接管|暂停|timeout|continuation_lost|qwen_retry_required|API Key/i);

  // Node's APIRequestContext does not use Chromium's host-resolver-rules.
  const site = path => page.evaluate(async path => {
    const res = await fetch(path, { cache:'no-store' });
    const { username, canManageAccounts } = await res.json();
    return { status:res.status, username, canManageAccounts };
  }, path);
  const origin = 'http://localhost:8082';
  await page.goto(origin + '/admin/dashboard');
  await page.locator('input[name=username]').fill('admin');
  await page.locator('input[name=password]').fill(process.env.SITE_ADMIN_PASSWORD);
  await page.locator('button[type=submit]').click();
  await text('当前范围内暂无检测数据');
  assert.equal((await site('/api/geo/session')).username, 'admin');
  assert.equal((await site('/api/admin/workspace')).canManageAccounts, true);
  await page.getByRole('link', { name:/前往 GEO管理/ }).click();
  await button(/批量粘贴/);
  await page.getByLabel('批量问题').fill(questions.join('\n'));
  await button(/添加 2 个问题/);
  for (const option of options) await option.check();
  assert.equal(await page.locator('.estimate').innerText(), '最多计 10 次');
  assert.ok(await page.getByRole('checkbox', { name: /DeepSeek/ }).isDisabled());
  assert.equal(await page.locator('.platform-choice img').evaluateAll(images =>
    images.filter(image => image.complete && image.naturalWidth).length), 6);
  await button(/保存设置/);
  await text(/已保存于/);
  await page.reload();
  await text(/还没有检测记录/);
  for (const [i, question] of questions.entries()) assert.equal(await page.getByLabel('问题 ' + (i+1), { exact:true }).inputValue(), question);
  for (const option of options) assert.ok(await option.isChecked());
  assert.equal(submissions.length, 0);
  const hold = join(tmpdir(), 'geo-qwen-paused');
  await writeFile(hold, '', { flag:'wx' });
  try {
    await button(/开始检测/);
    await text(/完成 9 \/ 10 · 有效 8 次/);
    await checkPrivacy();
    await page.reload();
    await text(/完成 9 \/ 10 · 有效 8 次/);
    await button("查看详情");
    await text('等待回答');
    await checkPrivacy();
    await page.keyboard.press('Escape');
  } finally { await unlink(hold); }
  await text('已结束');
  assert.equal(submissions.length, 1);
  assert.deepEqual(submissions[0].questions, questions);
  await button(/详\s*情/);
  await text(/完成 10 \/ 10 · 有效 9 次/);
  assert.equal(await page.getByText('联网已验证', { exact:true }).count(), 9);
  assert.equal(await page.getByText('无有效回答').count(), 1);
  await checkPrivacy();
  await page.locator('summary').first().click();
  await text('虚构来源');
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name:/数据总览/ }).click();
  await text(/2 个问题.*9 条回答.*5 个平台有数据/);
  for (const label of ['Kimi', '百度文心', '腾讯元宝']) {
    await page.getByRole('combobox', { name:'平台' }).click();
    await page.locator('.ant-select-item-option').getByText(label).click();
    await page.locator('.platform').getByText(label, { exact: true }).first().waitFor();
    if (label !== '腾讯元宝') await text(/2 个问题.*2 条回答.*1 个平台有数据/);
  }
  await text(/1 个问题.*1 条回答.*1 个平台有数据/);
  await page.evaluate(() => window.addEventListener('beforeprint', () => document.body.dataset.print = 'ok'));
  await button(/导出总览/);
  assert.equal(await page.locator('body').getAttribute('data-print'), 'ok');
  await button(/看 AI 原话/);
  await text('推荐云帆科技馆');
  assert.equal(await page.getByText('虚构问题甲', { exact:true }).count(), 1);
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name:/提及率/ }).click();
  await text('9 条回答中提及');
  assert.equal(await page.locator('.mention-question').count(), 2);
  await page.getByText('按月', { exact:true }).click();
  // A 30-day range may cover up to three months. The fixture belongs to the last one.
  const plot = page.locator('.plot');
  for (let i = 0; i < 3; i++) await plot.press('ArrowRight');
  await text(/提及 \d+ \/ 9 条回答/);
  await button('只看腾讯元宝');
  await text('1 条回答中提及');
  assert.equal(await page.locator('.mention-question').count(), 1);
  const [download] = await Promise.all([page.waitForEvent('download'), button(/导出 CSV/)]);
  assert.match(download.suggestedFilename(), /^提及率_.*\.csv$/);
  const csv = await readFile(await download.path(), 'utf8');
  assert.equal(csv.split('\r\n').length, 2);
  assert.match(csv, /腾讯元宝提及率/);
  assert.match(csv, /虚构问题甲/);
  assert.doesNotMatch(csv, /千问提及率|虚构展板乙/);
  await page.locator('.mention-cell button').click();
  await text('推荐云帆科技馆');
  assert.equal(await page.locator('.geo-answer').count(), 1);
  await page.keyboard.press('Escape');
  await button('查看全部平台');
  await text('9 条回答中提及');
  await page.getByRole('link', { name:/品牌对比/ }).click();
  await text('9 条有效回答');
  assert.equal(await page.locator('.brand-scroll tbody tr').count(), 6);
  assert.equal(await page.locator('.brand-scroll .brand-own td').count(), 9);
  assert.equal(await page.locator('.plot path').count(), 5);
  const sixth = page.getByRole('button', { name:'溪流科技馆' });
  assert.ok(await sixth.isDisabled());
  await button('星芽科技馆');
  await sixth.click();
  await page.locator('.plot').press('ArrowLeft');
  assert.equal(await page.locator('.plot-value').count(), 5);
  await button('筛选 AI 平台');
  await page.locator('.mention-picker').getByText('腾讯元宝').click();
  await text('8 条有效回答');
  assert.equal(await page.locator('.brand-scroll .brand-own td').count(), 8);
  assert.equal(await sixth.getAttribute('aria-pressed'), 'true');
  await page.locator('h1').click();
  await checkPrivacy();

  // Writing and detection share /admin/geo. Navigation must never start a second run.
  await page.setViewportSize({ width:390, height:844 });
  const nav = page.getByRole('navigation', { name:'官网工作台' });
  const active = nav.locator('[aria-current="page"]');
  assert.equal(await active.getAttribute('href'), '/admin/brands');
  assert.ok(await nav.evaluate(el => el.scrollWidth <= el.clientWidth));
  await nav.getByRole('link', { name:/内容优化/ }).click();
  await page.getByRole('heading', { name:'内容优化' }).waitFor();
  assert.equal(await active.getAttribute('href'), '/admin/geo?tab=writer');
  await nav.getByRole('link', { name:/GEO管理/ }).click();
  await text('已结束');
  assert.equal(await active.getAttribute('href'), '/admin/geo');
  assert.equal(await page.locator('.estimate').innerText(), '最多计 10 次');
  for (const option of options) assert.ok(await option.isChecked());
  assert.equal(submissions.length, 1);
  await button(/退\s*出/);
  await page.locator('input[name=username]').waitFor();
  assert.equal((await site('/api/geo/session')).status, 401);
  assert.equal((await site('/api/admin/workspace')).status, 401);
  await page.reload();
  await page.locator('input[name=username]').waitFor();
  assert.equal(await page.locator('.geo').count(), 0);
  assert.deepEqual(errors, []);
  console.log('官网工作台浏览器验收通过，管理员登录和退出、空状态、保存与刷新、手动提交、千问等待与刷新恢复、历史 9/10、候选来源、提及率、品牌对比、筛选、导出、打印、原话和移动端切换内容优化与 GEO管理均正常');
} finally {
  await browser.close();
}
