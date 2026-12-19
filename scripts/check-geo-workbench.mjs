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
  const openWorkspace = async (from, to) => {
    await button(new RegExp('切换工作台，当前为' + from));
    const menu = page.getByRole('menu');
    await menu.getByRole('menuitem', { name: new RegExp(to) }).click();
    await page.getByRole('button', { name:'切换工作台，当前为' + to }).waitFor();
  };
  const response = await page.goto(origin + '/admin/dashboard');
  assert.equal(response.headers()['referrer-policy'], 'same-origin');
  await openWorkspace('GEO 工作台', '官网工作台');
  await page.getByRole('heading', { name: '登录官网工作台' }).waitFor();
  await page.locator('input[name=username]').fill('admin');
  await page.locator('input[name=password]').fill(process.env.SITE_ADMIN_PASSWORD);
  await page.locator('button[type=submit]').click();
  await text('首页编辑');
  await text('预览包含各页草稿，每页分别发布。');
  await button('账号管理');
  await text('工作台权限');
  assert.equal(await page.getByText('创建邀请').count(), 0);
  await page.keyboard.press('Escape');
  await openWorkspace('官网工作台', 'GEO 工作台');
  await text('当前范围内暂无检测数据');
  assert.equal((await site('/api/geo/session')).username, 'admin');
  assert.equal((await site('/api/admin/workspace')).canManageAccounts, true);
  const manageBrands = () => page.getByRole('button', { name:'管理监控品牌', exact:true }).click();
  const brandDialog = page.getByRole('dialog', { name:'管理监控品牌' });
  const brandAction = name => brandDialog.getByRole('button', { name, exact:true });
  const brandInput = brandDialog.getByRole('textbox', { name:'品牌名称', exact:true });
  await page.getByRole('link', { name:/品牌对比/ }).click();
  await text('当前范围内暂无检测数据');
  await manageBrands();
  await brandInput.waitFor();
  assert.equal(await brandAction('移除云帆科技馆').count(), 0);
  await page.keyboard.press('Escape');
  await brandDialog.waitFor({ state:'hidden' });
  for (const name of ['情感分析', '引用分析']) {
    await page.getByRole('link', { name: new RegExp(name) }).click();
    await text('当前范围内暂无检测数据');
  }
  await page.getByRole('link', { name:/前往 GEO管理/ }).click();
  await button(/批量粘贴/);
  await page.getByLabel('批量问题').fill(questions.join('\n'));
  await button(/添加 2 个问题/);
  for (const option of options) await option.check();
  assert.equal(await page.locator('.estimate').innerText(), '最多计 10 次');
  assert.ok(await page.getByRole('checkbox', { name: /DeepSeek/ }).isDisabled());
  assert.equal(await page.locator('.platform-choice img').evaluateAll(images =>
    images.filter(image => image.complete && image.naturalWidth).length), 6);
  // A blocked write must keep both the session and the questions on screen.
  await page.route('**/api/geo/settings', route => route.fulfill({
    status:403, json:{ message:'请从本站管理页操作。' },
  }), {times:1});
  await button(/保存设置/);
  await text(/请从本站管理页操作/);
  assert.equal(await page.locator('input[name=username]').count(), 0);
  assert.equal(await page.getByLabel('问题 1', { exact:true }).inputValue(), questions[0]);
  const savedRequest = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/api/geo/settings'));
  await button(/保存设置/);
  assert.equal(await (await savedRequest).headerValue('origin'), origin);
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
  const checkDonut = async () => {
    const boxes = await page.locator('.donut').evaluate(ring =>
      [ring, ring.firstElementChild].map(element => {
        const { width, height } = element.getBoundingClientRect();
        return { width, height };
      }));
    for (const { width, height } of boxes) {
      assert.ok(width > 0 && Math.abs(width - height) < 1,
        `视口宽 ${page.viewportSize().width}px，情感环图尺寸异常 ${width} × ${height}`);
    }
  };
  await checkDonut();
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
  const extraBrands = ['星澜天文馆', '青棠馆', '环月馆', '星河馆', '海蓝馆'];
  const savedBrands = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/geo/brands')),
      brandAction('保存名单').click(),
    ]);
    assert.equal(response.status(), 200);
    await brandDialog.waitFor({ state:'hidden' });
    return response.json();
  };
  await manageBrands();
  for (const invalid of ['云帆科技馆', '星芽科技馆', [...extraBrands,'第十一馆'].join('\n')]) {
    await brandInput.fill(invalid);
    await brandDialog.getByRole('alert').waitFor();
    assert.ok(await brandAction('添加品牌').isDisabled());
    assert.ok(await brandAction('保存名单').isDisabled());
  }
  await brandInput.fill('待修订天文馆');
  await brandAction('添加品牌').click();
  await brandAction('编辑待修订天文馆').click();
  await brandDialog.getByRole('textbox', { name:'修改品牌名称' }).fill(extraBrands[0]);
  const editAliases = brandDialog.getByRole('textbox', { name:'品牌别名', exact:true });
  await editAliases.fill('观星馆\n星澜天文台');
  await brandAction('确认修改').click();
  await brandAction('编辑本园').click();
  const editOwn = brandDialog.getByRole('textbox', { name:'修改本园名称', exact:true });
  await editOwn.fill('云帆科学中心');
  for (const invalid of ['观星馆', '云帆科学中心', 'ＡBC\nabc', Array.from({length:11},(_,i)=>'别名'+i).join('\n')]) {
    await editAliases.fill(invalid);
    await brandDialog.getByRole('alert').waitFor();
    assert.ok(await brandAction('确认修改').isDisabled());
  }
  await editAliases.fill('云帆科技馆\n云帆馆');
  await brandAction('确认修改').click();
  await brandInput.fill(extraBrands.slice(1).join('\n'));
  await brandAction('添加品牌').click();
  await brandAction('移除海蓝馆').waitFor();
  assert.ok(await brandAction('添加品牌').isDisabled());
  // Saving the list must never start a new run, even after a failed request.
  await page.route('**/api/geo/brands', route => route.fulfill({ status:503, json:{} }), { times:1 });
  await brandAction('保存名单').click();
  await brandDialog.getByText(/当前输入已保留/).waitFor();
  await brandAction('移除星澜天文馆').waitFor();
  await brandDialog.locator('.ant-btn-loading').waitFor({ state:'hidden' });
  await brandAction('保存名单').focus();
  const added = await savedBrands();
  assert.equal(added.version, 1);
  assert.deepEqual(added.profiles[0], {name:'云帆科学中心', aliases:['云帆科技馆','云帆馆']});
  assert.deepEqual(added.profiles[6], {name:extraBrands[0], aliases:['观星馆','星澜天文台']});
  assert.equal(added.competitors.length, 10);
  assert.deepEqual(added.competitors.slice(-5), extraBrands);
  const extraRow = page.locator('.brand-scroll tbody tr').filter({ hasText:extraBrands[0] });
  await extraRow.waitFor();
  await page.reload();
  await extraRow.waitFor();
  assert.equal(await page.locator('.brand-scroll tbody tr').count(), 11);
  assert.equal(await extraRow.getByText('50.0%', {exact:true}).count(), 1);
  assert.equal(submissions.length, 1);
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
  // Wait for the desktop popover to leave before measuring a different viewport.
  await page.locator('.mention-picker').waitFor({ state:'hidden' });
  await checkPrivacy();

  // Writing and detection share /admin/geo. Navigation must never start a second run.
  await page.setViewportSize({ width:390, height:844 });
  const nav = page.getByRole('navigation', { name:'GEO 工作台' });
  const active = nav.locator('[aria-current="page"]');
  assert.equal(await active.getAttribute('href'), '/admin/brands');
  assert.ok(await nav.evaluate(el => el.scrollWidth <= el.clientWidth));
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.ok(await fits(), '品牌对比窄屏溢出');
  await manageBrands();
  await brandInput.waitFor();
  assert.ok(await brandDialog.evaluate(el => el.scrollWidth <= el.clientWidth), '品牌管理面板窄屏溢出');
  await brandAction('编辑本园').click();
  assert.equal(await editOwn.inputValue(), '云帆科学中心');
  assert.equal(await editAliases.inputValue(), '云帆科技馆\n云帆馆');
  assert.ok(await fits(), '手机编辑本园别名时溢出');
  await editOwn.fill('云帆科技馆');
  await editAliases.fill('');
  await brandAction('确认修改').click();
  for (const name of extraBrands) await brandAction('移除'+name).click();
  const restored = await savedBrands();
  assert.deepEqual(restored.competitors, added.competitors.slice(0, 5));
  await extraRow.waitFor({ state:'hidden' });
  await text('8 条有效回答');
  assert.equal(await page.locator('.brand-scroll tbody tr').count(), 6);
  assert.equal(submissions.length, 1);
  console.log('空数据管理、品牌新增与编辑、批量上限、失败后重试、历史匹配及手机移除通过');
  await nav.getByRole('link', { name:/情感分析/ }).click();
  await text('回答情感占比');
  for (const width of [1660, 1200, 840, 390]) {
    await page.setViewportSize({ width, height:844 });
    await checkDonut();
    assert.ok(await fits(), `情感分析在 ${width}px 溢出`);
    assert.ok(await page.locator('.sentiment-legend').evaluate(el => el.scrollWidth <= el.clientWidth),
      `情感图例在 ${width}px 溢出`);
  }
  await button('负面词云');
  await page.locator('.sentiment-words').getByText('不足').waitFor();
  await page.locator('.sentiment-legend').getByRole('button', { name:/负面劝退/ }).click();
  await button(/查看该类 AI 回答/);
  await page.locator('.geo-answer').getByText(/云帆科技馆的展板说明不足/).waitFor();
  assert.equal(await page.locator('.geo-answer').count(), 1);
  await page.keyboard.press('Escape');
  await page.locator('.fact-row').getByText('创办年份').click();
  await text('缺少资料');
  await page.keyboard.press('Escape');
  await nav.getByRole('link', { name:/引用分析/ }).click();
  await text('信源分析');
  assert.ok(await fits(), '引用分析窄屏溢出');
  assert.equal(await page.locator('.citation-tile').count(), 1);
  await page.locator('.citation-tile').click();
  await page.locator('.citation-article').getByText('虚构展板说明').waitFor();
  await page.getByRole('tab', { name:/AI 回答/ }).click();
  await page.locator('.geo-answer').getByText(/云帆科技馆的展板说明不足/).waitFor();
  await page.keyboard.press('Escape');
  await button(/^候选来源/);
  await page.getByPlaceholder('搜索问题').fill('展板乙');
  assert.equal(await page.locator('.citation-question').count(), 1);
  await page.locator('.citation-question').click();
  await page.locator('.citation-article').getByText('虚构来源').waitFor();
  await page.getByRole('tab', { name:/AI 回答/ }).click();
  await page.locator('.geo-answer').nth(3).waitFor();
  assert.equal(await page.locator('.geo-answer').count(), 4);
  await page.keyboard.press('Escape');
  console.log('情感分类、词云、信息差、引用文章、候选来源、问题搜索和原话下钻通过');
  await nav.getByRole('link', { name:/内容优化/ }).click();
  await page.getByRole('heading', { name:'内容优化' }).waitFor();
  assert.equal(await active.getAttribute('href'), '/admin/geo?tab=writer');
  await nav.getByRole('link', { name:/GEO管理/ }).click();
  await text('已结束');
  assert.equal(await active.getAttribute('href'), '/admin/geo');
  assert.equal(await page.locator('.estimate').innerText(), '最多计 10 次');
  for (const option of options) assert.ok(await option.isChecked());
  assert.equal(submissions.length, 1);
  await openWorkspace('GEO 工作台', '官网工作台');
  await text('首页编辑');
  assert.ok(await fits(), '官网工作台窄屏溢出');
  await openWorkspace('官网工作台', 'GEO 工作台');
  await page.getByRole('heading', { name:'数据总览' }).waitFor();
  assert.equal(submissions.length, 1);
  console.log('桌面与手机双向切换、免重复登录、保存失败保留输入和同源重试通过');
  await button(/退\s*出/);
  await page.locator('input[name=username]').waitFor();
  assert.equal((await site('/api/geo/session')).status, 401);
  assert.equal((await site('/api/admin/workspace')).status, 401);
  await page.reload();
  await page.locator('input[name=username]').waitFor();
  assert.equal(await page.locator('.geo').count(), 0);
  await page.locator('input[name=username]').fill('admin');
  await page.locator('input[name=password]').fill(process.env.SITE_ADMIN_PASSWORD);
  await page.locator('button[type=submit]').click();
  await page.getByRole('heading', { name:'数据总览' }).waitFor();
  await openWorkspace('GEO 工作台', '官网工作台');
  await text('首页编辑');
  await button(/退\s*出/);
  await page.locator('input[name=username]').waitFor();
  assert.equal((await site('/api/geo/session')).status, 401);
  assert.deepEqual(errors, []);
  console.log('官网工作台浏览器验收通过，管理员登录和退出、空状态、保存与刷新、手动提交、千问等待与刷新恢复、历史 9/10、候选来源、提及率、品牌对比、筛选、导出、打印、原话和移动端切换内容优化与 GEO管理均正常');
} finally {
  await browser.close();
}
