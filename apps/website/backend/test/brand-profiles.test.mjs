import test from 'node:test';
import assert from 'node:assert/strict';
import { brandSettings, loadBrands } from '../dist/geo/brand-settings.js';
import { brandMatcher } from '../dist/geo/brand-match.js';
import { annotate, snapshot } from '../dist/geo/outcomes.js';
import { sentimentReport } from '../dist/geo/sentiment.js';
import { compareBrands } from '../dist/geo/metrics.js';

const profiles = [
  { name:'云川示范园', aliases:['云川', 'ＹＣ（东）', 'Y.C+'] },
  { name:'云川星河示范园', aliases:['星河', '小云川'] },
];
const names = profiles.map(p => p.name);
const match = brandMatcher(profiles);
const score = answer => annotate(answer, names, match);

test('本园与竞品共用名称和别名校验，不接受越权字段、重复或超出容量', () => {
  const valid = [
    ...profiles,
    ...Array.from({length:9}, (_,i) => ({ name:'测试园'+i, aliases:Array.from({length:10}, (_,j) => i+'号园名'+j) })),
  ];
  const validate = profiles => brandSettings({ version:2, profiles });
  const result = validate(valid);
  assert.deepEqual(result.profiles, valid);
  assert.deepEqual(result.competitors, valid.slice(1).map(p=>p.name));
  assert.deepEqual(validate([{ name:'  甲园 ', aliases:['  甲分园  '] }]).profiles, [{ name:'甲园', aliases:['甲分园'] }]);
  for (const invalid of [
    [], null, [null], ['甲'], [{ name:'甲' }], [{ ...profiles[0], owner:'某客户' }],
    [...valid, { name:'超出容量', aliases:[] }], [{ name:'甲', aliases:Array.from({length:11},(_,i)=>'名'+i) }],
    [profiles[0], { name:'乙', aliases:['云川示范园'] }], [profiles[0], { name:'乙', aliases:['yc(东)'] }],
    [{ name:'甲', aliases:['**甲**'] }], [{ name:'甲', aliases:['Ａ', 'a'] }],
    ...['', '   ', '甲\n乙', '甲｜乙', '☆', '虚'.repeat(101), null, 123].map(item => [{ name:'甲', aliases:[item] }]),
  ]) assert.throws(() => validate(invalid), {status:400});
  assert.throws(() => brandSettings({ version:1, profiles, competitors:[] }), {status:400});
  assert.throws(() => brandSettings({ version:1, profiles, owner:'其它客户' }), {status:400});
});

test('旧名单保留版本和原有次序，明确清空竞品时不重新启用部署初值', async () => {
  const env = { SITE_NAME:process.env.SITE_NAME, GEO_COMPETITORS:process.env.GEO_COMPETITORS };
  try {
    process.env.SITE_NAME='云川示范园';
    process.env.GEO_COMPETITORS='星河|日月';
    const fake = rows => ({ query:async () => ({rows}) });
    const fallback = await loadBrands(fake([]), 'customer:sample');
    assert.deepEqual(fallback.names, ['云川示范园','星河','日月']);
    assert.equal(fallback.version, 0);
    const prior = await loadBrands(fake([{version:3, competitors:[], profiles:null}]), 'customer:sample');
    assert.deepEqual(prior.profiles, [{name:'云川示范园',aliases:[]}]);
    assert.equal(prior.version, 3);
  } finally {
    for (const key of ['SITE_NAME','GEO_COMPETITORS']) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
  }
});

test('重叠名称按完整匹配归属，别名不重复计入提及、推荐和情感', () => {
  assert.deepEqual(score('首推云川星河示范园。小云川很棒。'), [
    {brand:names[1], position:1, sentiment:'positive'},
  ]);
  assert.deepEqual(score('云川示范园又名云川。首推 **yc(东)**。小云川不推荐。'), [
    {brand:names[0], position:1, sentiment:'positive'},
    {brand:names[1], position:undefined, sentiment:'negative'},
  ]);
  assert.equal(score('yxc')[0], undefined);
  assert.equal(score('y.c+')[0].brand, names[0]);
  assert.equal(score('推荐云川。ＹＣ（东）不推荐。')[0].sentiment, undefined);
  const rows = ['云川与星河', '云川示范园和云川', '小云川'].map(answer =>
    ({day:'2026-01-01', platform:'qwen', mentions:score(answer)}));
  const { ranking } = compareBrands(rows, names, ['2026-01-01'], ['qwen']);
  assert.deepEqual(ranking.map(r=>[r.mentions,r.rate]), [[2,66.7],[2,66.7]]);
});

test('批次快照按提交时的别名入库，保留原文并按别名位置摘录和提取情感词', () => {
  const answer = '云川星河示范园师资雄厚。' + '出行说明。'.repeat(80) + '首推云川。';
  const batch = { names, profiles, upstream_id:'mock', total:1, questions:['推荐哪家？'], platforms:['doubao'] };
  const result = snapshot({
    run_id:'mock', status:'completed', total:1, finished:1, paused_platforms:[],
    results:[{ question_index:0, platform:'doubao', channel:'consumer_web', question:batch.questions[0], answer,
      answer_status:'completed', search_status:'verified', search_evidence:'source_panel', error:null, sources:[] }],
  }, batch);
  assert.equal(result.items[0].payload.answer, answer);
  assert.deepEqual(result.items[0].mentions.map(m=>m.brand), names);
  const report = sentimentReport([{day:'2026-01-01', mentioned:true, sentiment:'positive', answer}],
    names[0], ['2026-01-01'], match);
  assert.deepEqual(report.words.positive, [{word:'首推', count:1}]);
  assert.ok(report.excerpts[0].text.endsWith('首推云川。'));
});
