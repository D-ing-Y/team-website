import test from 'node:test';
import assert from 'node:assert/strict';
import { dateRange, summarize } from '../dist/geo/metrics.js';
import { annotate, snapshot } from '../dist/geo/outcomes.js';
import { identity, workspace } from '../dist/geo/auth.js';
import { submission } from '../dist/geo/sync.js';
import { readFileSync } from 'node:fs';

const dates = dateRange(3, Date.parse('2026-12-31T16:00:00Z'));
const names = ['甲', '乙', '丙'];
const base = { day: dates[2], platform: 'deepseek', question: '问题一', citations: [], mentions: [] };

test('Shanghai rollover, missing days, no mentions and no samples', () => {
  assert.deepEqual(dates, ['2026-12-30', '2026-12-31', '2027-01-01']);
  const empty = summarize([], names, dates);
  assert.equal(empty.ranking[0].rank, null);
  assert.deepEqual(empty.trend[0].rates, [null, null, null]);
  assert.equal(empty.platforms.length, 4);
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
  assert.deepEqual(result.platforms.map(p => p.rate), [50, 0, 100, 0]);
  assert.equal(result.questions, 1);
});

const fixture = name => JSON.parse(readFileSync(new URL('../../geo-qa/examples/' + name + '.json', import.meta.url)));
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

test('规则标注保留不确定性，不将提及顺序、否定或纯列表作为推荐', () => {
  assert.deepEqual(annotate('首推甲。乙不推荐。丙位于城南。',names).map(x=>x.sentiment), ['positive','negative','neutral']);
  assert.deepEqual(annotate('1. 甲\n2. 乙',names).map(x=>x.position),[undefined,undefined]);
  assert.deepEqual(annotate('推荐清单：\n1. **甲**\n2. 乙',names).map(x=>x.position),[1,2]);
  assert.equal(annotate('不推荐甲。',names)[0].position,undefined);
  assert.equal(annotate('甲和乙。',names)[0].sentiment,undefined);
});

test('个人令牌、工作区、演示与原只读令牌分离', () => {
  const a='1'.repeat(64), b='2'.repeat(64);
  Object.assign(process.env,{GEO_USERS:'tenant/alice:'+a+',other/bob:'+b, GEO_TOKEN:'legacy-test',
    GEO_WORKSPACE_SECRET:'3'.repeat(64), SEED_DEMO:'true'});
  assert.equal(identity(),'demo');
  assert.throws(()=>identity(undefined,true));
  assert.throws(()=>identity('Bearer legacy-test',true));
  assert.equal(identity('Bearer '+a,true),'tenant/alice');
  assert.notEqual(workspace(identity('Bearer '+a)), workspace(identity('Bearer '+b)));
});
