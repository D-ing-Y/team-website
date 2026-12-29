import test from 'node:test';
import assert from 'node:assert/strict';
import { compareBrands, dateRange, summarize } from '../dist/geo/metrics.js';
import { brandSettings } from '../dist/geo/brand-settings.js';
import { annotate, snapshot, customerResults } from '../dist/geo/outcomes.js';
import { customerOwner, GeoAdminGuard, RelayGuard } from '../dist/geo/auth.js';
import { submission, settings } from '../dist/geo/sync.js';
import { DailyDetection, dailyRequestId, dailySlot } from '../dist/geo/daily.js';
import { GeoService, NotAccepted } from '../dist/geo/provider.js';
import { readFileSync } from 'node:fs';

const dates = dateRange(3, Date.parse('2026-12-31T16:00:00Z'));
const names = ['甲', '乙', '丙'];

test('北京时间早晚各一个十分钟窗口，客户、日期和时段分别去重', () => {
  const morning = Date.parse('2026-12-31T01:00:00Z');
  for (const hour of [9, 21]) {
    const start = morning + (hour - 9) * 3_600_000;
    const slot = '2026-12-31T' + String(hour).padStart(2, '0');
    assert.equal(dailySlot(start - 1), undefined);
    assert.equal(dailySlot(start), slot);
    assert.equal(dailySlot(start + 599_999), slot);
    assert.equal(dailySlot(start + 600_000), undefined);
  }
  const id = (owner, now) => dailyRequestId(owner, dailySlot(now));
  const key = id('customer:a', morning);
  assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(key, id('customer:a', morning + 30_000));
  assert.notEqual(key, id('customer:b', morning));
  assert.notEqual(key, id('customer:a', morning + 43_200_000));
  assert.notEqual(key, id('customer:a', morning + 86_400_000));
});

test('没有设置、清空、未选平台、全离线均不提交，恢复后只发给选中的平台', async () => {
  const start = Date.parse('2026-12-22T13:00:00Z');
  const sent = [];
  let saved, ready = false, checks = 0;
  const sync = {
    owner: 'customer:example',
    db: { query: async (sql, params) => {
      assert.equal(params[0], 'customer:example');
      const rows = sql.includes('geo.settings') && saved ? [saved] : [];
      return { rows, rowCount: rows.length };
    } },
    current: { availability: async ({ allowCached }) => {
      checks++;
      assert.equal(allowCached, false);
      return { platforms: [{ platform: 'doubao', available: ready }, { platform: 'qwen', available: true }] };
    } },
    submit: async task => sent.push(task),
  };
  for (saved of [undefined, { questions: [], platforms: ['qwen'] }, { questions: ['问题'], platforms: [] }]) {
    await new DailyDetection().check(sync, () => start);
  }
  saved = { questions: ['问题'], platforms: ['doubao'] };
  const daily = new DailyDetection();
  const baseline = checks;
  await Promise.all([daily.check(sync, () => start), daily.check(sync, () => start)]);
  ready = true;
  await daily.check(sync, () => start + 3_000);
  assert.equal(checks, baseline + 1);
  assert.equal(sent.length, 0);
  await daily.check(sync, () => start + 30_000);
  await daily.check(sync, () => start + 60_000);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].platforms, ['doubao']);
  let time = start + 599_000;
  sync.current.availability = async () => {
    time += 2_000;
    return { platforms: [{ platform: 'doubao', available: true }] };
  };
  await new DailyDetection().check(sync, () => time);
  assert.equal(sent.length, 1); // Don't enqueue after a slow platform check crosses the cutoff.
});

test('品牌名校验与原话匹配采用相同的归一化规则', () => {
  const original = process.env.SITE_NAME;
  process.env.SITE_NAME = '星空园';
  try {
    const validate = competitors => brandSettings({ version: 0, competitors }).competitors;
    assert.deepEqual(validate([' 远山 ', '静水（北园）']), ['远山', '静水（北园）']);
    for (const invalid of [['  '], ['星空园'], ['**星空园**'], ['ＡBc','abc'], ['远山｜东'], ['\u200b远山'],
      ['远\n山'], ['\ud801'], ['👏'], [undefined], ['甲'.repeat(101)]]) assert.throws(() => validate(invalid));
    assert.deepEqual(annotate('首推 **ABC** 和 Ｄｅｆ。', ['ＡＢＣ','def']).map(m => m.position), [undefined, undefined]);
  } finally {
    if (original === undefined) delete process.env.SITE_NAME;
    else process.env.SITE_NAME = original;
  }
});
const base = { day: dates[2], platform: 'deepseek', question: '问题一', citations: [], mentions: [] };

test('Shanghai rollover, missing days, no mentions and no samples', () => {
  assert.deepEqual(dates, ['2026-12-30', '2026-12-31', '2027-01-01']);
  const empty = summarize([], names, dates);
  assert.equal(empty.ranking[0].rank, null);
  assert.deepEqual(empty.trend[0].rates, [null, null, null]);
  assert.deepEqual(empty.platforms.map(p => p.platform), ['deepseek','doubao','qwen','yuanbao','kimi','wenxin']);
  const result = summarize([base], names, dates, 'deepseek');
  assert.deepEqual(result.trend[2].rates, [0, 0, 0]);
  assert.equal(result.platforms.length, 1);
  assert.equal(result.ranking[0].rank, null);
});

test('ties, nested recommendations, sentiment, domains and platform denominators', () => {
  const rows = [1, 3, 5, 8, null].map((position, i) => ({
    ...base, platform: i ? 'qwen' : 'deepseek',
    mentions: [{ brand: '甲', position, sentiment: i ? 'neutral' : undefined }, { brand: '乙' }],
    citations: [i ? 'https://www.example.org/a' : 'https://example.org/b'],
  }));
  const result = summarize([...rows, base], names, dates);
  assert.deepEqual(result.ranking.map(r => r.rank), [1, 1, null]);
  assert.deepEqual(result.ranking[0], {
    brand: '甲', rank: 1, total: 6, mentions: 5, rate: 83.3,
    first: 16.7, top3: 33.3, top5: 50, recommended: 66.7,
  });
  assert.deepEqual(result.sentiment, { positive: 0, neutral: 4, negative: 0, unknown: 1 });
  assert.deepEqual(result.citations, [{ domain: 'example.org', count: 5 }]);
  assert.deepEqual(result.platforms.map(p => p.rate), [50, 0, 100, 0, 0, 0]);
  assert.equal(result.questions, 1);
  assert.deepEqual(result.trend[2].rates, [83.3, 83.3, 0]);
});

const fixture = name => JSON.parse(readFileSync(new URL('../../../../packages/contracts/examples/' + name + '.json', import.meta.url)));
const batch = { ...fixture('request'), names, upstream_id: fixture('accepted').run_id, total: 4 };

test('联问样例按进度处理，保留未验证原话，候选来源与引用分开', () => {
  const paused = snapshot(fixture('paused'), batch);
  assert.equal(paused.items.length, 4);
  assert.equal(paused.finished, 3);
  assert.deepEqual(paused.paused, ['yuanbao']);
  const result = snapshot(fixture('completed'), batch);
  assert.equal(result.finished, 4);
  assert.equal(result.items.filter(({payload: p}) => p.answer_status === 'completed' && p.search_status === 'verified').length, 3);
  assert.equal(result.items.flatMap(row => row.payload.sources).length, 3);
  assert.equal(result.items.flatMap(row => row.payload.citations).length, 1);
  const invalid = fixture('completed');
  invalid.results[1].platform = 'doubao';
  assert.throws(() => snapshot(invalid, batch));
  assert.throws(() => snapshot({ ...fixture('completed'), run_id: 'other' }, batch));
  const unsafe = fixture('completed');
  unsafe.results[0].sources.push({url:'javascript:alert(1)'}, {url:'https://example.org/museum/hours#a'});
  assert.equal(snapshot(unsafe, batch).items[0].payload.sources.length, 1);
});

test('保留重复问题与空格，拒绝重复平台、额外字段和越界输入', () => {
  const input = {requestId: batch.upstream_id, questions: [' Q ',' Q '], platforms: ['deepseek']};
  assert.deepEqual(submission(input), input);
  for (const fields of [{platforms:['qwen','qwen']}, {platforms:[]}, {questions:[' ']},
    {questions: Array(11).fill('Q')}, {owner:'x'}, {requestId:'x'}]) {
    assert.throws(() => submission({...input,...fields}));
  }
});

test('六个平台可同批检测，Kimi 与百度文心使用各自的网页回答、来源和统计', () => {
  const selected = [...batch.platforms, 'kimi', 'wenxin'];
  const input = { requestId: batch.upstream_id, questions: batch.questions, platforms: selected };
  assert.deepEqual(submission(input), input);
  assert.throws(() => submission({ ...input, platforms: [...selected, 'other'] }));
  const raw = fixture('completed');
  const web = raw.results.find(item => item.platform === 'doubao');
  for (const platform of ['kimi','wenxin']) {
    const link = { url: 'https://example.org/' + platform, title: platform };
    raw.results.push({ ...web, platform, answer: platform === 'kimi' ? '推荐甲' : '推荐乙', sources: [link],
      citations: platform === 'kimi' ? [link] : [] });
  }
  raw.total = raw.finished = 6;
  const items = snapshot(raw, { ...batch, platforms: selected, total: 6 }).items.slice(-2);
  const visible = customerResults(items.map(item => item.payload));
  assert.deepEqual(visible.map(row => row.sources[0].url), ['https://example.org/kimi', 'https://example.org/wenxin']);
  assert.deepEqual(visible.map(row => row.citations.length), [1, 0]);
  const rows = items.map(({payload, mentions}) => ({ ...base, platform: payload.platform, mentions }));
  assert.deepEqual(summarize(rows, names, dates).platforms.slice(-2).map(p => p.rate), [100, 0]);
  raw.results.at(-1).channel = 'official_api';
  assert.throws(() => snapshot(raw, { ...batch, platforms: selected, total: 6 }));
});

test('规则标注保留不确定性，不将提及顺序、否定或纯列表作为推荐', () => {
  assert.deepEqual(annotate('首推甲。乙不推荐。丙位于城南。',names).map(x=>x.sentiment), ['positive','negative','neutral']);
  assert.deepEqual(annotate('1. 甲\n2. 乙',names).map(x=>x.position),[undefined,undefined]);
  assert.deepEqual(annotate('推荐清单：\n1. **甲**\n2. 乙',names).map(x=>x.position),[1,2]);
  assert.equal(annotate('不推荐甲。',names)[0].position,undefined);
  assert.equal(annotate('甲和乙。',names)[0].sentiment,undefined);
});

test('GEO 只接受主账号且禁止跨站、非 JSON 写入及浏览器指定园所', () => {
  const ctx = req => ({ switchToHttp: () => ({ getRequest: () => req }) });
  const guard = new GeoAdminGuard();
  const req = { method: 'GET', headers: {}, session: { username: 'admin' }, query: {} };
  assert.equal(guard.canActivate(ctx(req)), true);
  for (const change of [{session:undefined}, {session:{username:'teacher01'}},
    {headers:{'sec-fetch-site':'cross-site'}}, {method:'POST'}, {query:{customerId:'another'}}]) {
    assert.throws(() => guard.canActivate(ctx({...req, ...change})));
  }
});

test('写入进程只接受工作台内部凭证和匹配的园所', () => {
  const key = 'ab'.repeat(32);
  const guard = new RelayGuard();
  const allowed = (authorization, id) => guard.canActivate({switchToHttp: () => ({
    getRequest: () => ({ headers: {authorization, 'x-expected-customer-id':id} })
  })});
  const old = process.env;
  process.env = {...old, GEO_RELAY_KEY:key, GEO_CUSTOMER_ID:'test'};
  try {
    assert.equal(allowed('Bearer ' + key, 'test'), true);
    assert.equal(allowed('Bearer ' + key, 'other'), false);
    assert.equal(allowed(undefined, 'test'), false);
    assert.equal(allowed('Bearer ' + 'f'.repeat(64), 'test'), false);
  } finally { process.env = old; }
});

test('客户 ID 来自服务端配置，与旧个人和演示记录隔离', () => {
  process.env.GEO_CUSTOMER_ID = 'demo';
  assert.equal(customerOwner(), 'customer:demo');
  for (const invalid of ['', 'site/admin', 'x:y']) {
    process.env.GEO_CUSTOMER_ID = invalid;
    assert.throws(() => customerOwner());
  }
});

test('设置支持空草稿、版本校验，不接受外部客户或无效问题', () => {
  const draft = { questions: [], platforms: [], version: 0 };
  assert.deepEqual(settings(draft), draft);
  for (const fields of [{version: -1}, {version:1.5}, {version:'1'}, {customerId:'abc'}, {questions: [' ']},
    {questions:['题'.repeat(4001)]},{platforms:['other']}, {platforms:['qwen','qwen']}]) {
    assert.throws(() => settings({...draft,...fields}));
  }
  assert.throws(() => submission({ requestId: batch.upstream_id, questions: [], platforms: [] }));
});

test('平台状态只提供名称与可用性，不传递上游维护详情', async t => {
  const id = process.env.GEO_CUSTOMER_ID = 'tenant-1';
  const key = 'a'.repeat(64);
  const service = new GeoService('http://geo.invalid', key);
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'http://geo.invalid/v2/platforms');
    assert.equal(init.headers.Authorization, 'Bearer ' + key);
    assert.equal(init.headers['X-Expected-Customer-Id'], id);
    assert.equal(init.redirect, 'error');
    return Response.json({platforms: [
      {platform:'qwen', available: true, detail: 'internal'},
      {platform:'doubao', available: false, reason:'needs_login'},
      {platform:'kimi', available:true, reason:'internal'},
      {platform:'other', available:true}
    ]});
  });
  assert.deepEqual(await service.availability(), { platforms: [
    { platform:'deepseek', available:false }, {platform:'doubao', available:false},
    { platform:'qwen', available:true }, {platform:'yuanbao', available:false},
    { platform:'kimi', available:true }, {platform:'wenxin', available:false}
  ]});
  assert.equal(mock.mock.calls.length, 1);
});

test('暂停与失败信息脱敏，不把登录操作传给客户', () => {
  const items = snapshot(fixture('paused'), batch).items;
  const row = items.find(({payload})=>payload.platform === 'yuanbao');
  assert.equal(row.payload.answer_status,'paused');
  assert.equal(row.payload.error,null);
  assert.equal('channel' in row.payload, false);
  const final = fixture('completed');
  final.results[0].error = 'operator-only';
  final.results[0].answer_status = 'needs_login';
  const result = snapshot(final, batch);
  assert.equal(result.items[0].payload.answer_status, 'failed');
  assert.equal(result.items[0].payload.error, '未能获取回答');
});

test('历史快照隐藏暂停、异常内容和无效原文，保留正常回答', () => {
  const live = snapshot(fixture('paused'), batch).items.map(i=>i.payload);
  const visible = customerResults(live);
  assert.equal(visible.length, 3);
  assert.equal(visible.some(item => item.platform === 'yuanbao'), false);
  assert.equal(visible.filter(item => item.answer_status === 'completed').length, 2);
  const terminal = ['partial','failed','completed'].map(answer_status => ({
    ...live[0],answer_status,answer:'operator-only',search_status:'unverified',error:'needs_login',
    sources:[{url:'https://example.org/internal'}], citations:[{url:'https://example.org/internal'}],
  }));
  const result = customerResults(terminal);
  assert.equal(result.every(item => item.answer_status === 'empty' && item.error === null),true);
  assert.doesNotMatch(JSON.stringify(result), /operator-only|needs_login|internal/);
});

test('临时断开时沿用最近平台列表，失败不会续期，明确关闭立即生效', async t => {
  const client = new GeoService('http://geo.invalid','a'.repeat(64));
  let now = 1000, online = true, ready = true;
  t.mock.method(Date,'now',()=>now);
  client.request = async () => {
    if (!online) throw new Error();
    return {platforms:[{platform:'qwen',available:ready}]};
  };
  const available = async () => (await client.availability()).platforms.filter(p=>p.available).length;
  assert.equal(await available(),1);
  online = false;
  now += 590000;
  assert.equal(await available(),1);
  assert.ok((await client.availability({ allowCached: false })).platforms.every(item => !item.available));
  now += 10000;
  assert.equal(await available(),0);
  online = true;
  assert.equal(await available(),1);
  ready = false;
  assert.equal(await available(),0);
});

test('仅 DNS 与建立连接失败视为未发送，连接重置仍需按原编号查询', async t => {
  const client = new GeoService('http://geo.invalid','a'.repeat(64));
  let code = 'ECONNREFUSED';
  t.mock.method(globalThis,'fetch',async () => { throw new TypeError('fetch failed',{cause:{code}}); });
  await assert.rejects(client.request('runs','POST',{}),NotAccepted);
  code = 'ENOTFOUND';
  await assert.rejects(client.request('runs','POST',{}),NotAccepted);
  code = 'ECONNRESET';
  await assert.rejects(client.request('runs','POST',{}),TypeError);
});

test('只在上游明确拒绝时允许重新排队，查询 404 与服务 5xx 保持原任务', async t => {
  const client = new GeoService('http://geo.invalid','a'.repeat(64));
  let status;
  t.mock.method(globalThis,'fetch',async () => Response.json({}, {status}));
  for (status of [401, 403, 409]) await assert.rejects(client.request('runs','POST',{}),NotAccepted);
  for (status of [404, 500, 503]) {
    await assert.rejects(client.request('runs','POST',{}), e => !(e instanceof NotAccepted));
  }
});

test('品牌对比按平台计算提及率，合计推荐位按有效回答加权，趋势与配置顺序一致', () => {
  const samples = [
    { ...base, platform:'qwen', mentions:[{brand:'乙', position:1}, {brand:'甲', position:3}] },
    { ...base, mentions:[{brand:'乙', position:5}] },
    base, { ...base, day:dates[1] },
  ];
  const data = compareBrands(samples, names, dates, ['deepseek','qwen','kimi']);
  assert.equal(data.total, 4);
  assert.deepEqual(data.ranking.map(r => r.brand), names);
  const [own, rival] = data.ranking;
  assert.deepEqual(own.platforms.map(p=>[p.total,p.rate]), [[3,0],[1,100],[0,0]]);
  assert.deepEqual([own.first, own.top3, own.top5], [0,25,25]);
  assert.deepEqual([rival.first, rival.top3, rival.top5], [25,25,50]);
  assert.deepEqual(data.trend.map(d=>[d.total, ...d.rates]), [
    [0,null,null,null], [1,0,0,0], [3,33.3,66.7,0],
  ]);
  assert.equal(compareBrands([], ['甲'], dates, ['qwen']).trend[0].rates[0], null);
});
