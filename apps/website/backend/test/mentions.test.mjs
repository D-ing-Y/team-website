import test from 'node:test';
import assert from 'node:assert/strict';
import { mentionFilters, mentionReport } from '../dist/geo/mentions.js';
import { dateRange, summarize } from '../dist/geo/metrics.js';

const dates = dateRange(8, Date.parse('2026-02-02T12:00:00Z')); // Monday through next Monday
const names = ['星芽', '云朵', '青禾'];
function sample(i, platform, question, ...positions) {
  return { day: dates[i], platform, question, citations: [],
    mentions: positions.flatMap((position, j) => position === 0 ? [] : [{ brand:names[j], position }]) };
}
const rows = [
  sample(0, 'qwen', '课程？', 1, 2),
  sample(0, 'qwen', '课程？', 0, 1),
  sample(0, 'doubao', '接送？'),
  sample(1, 'kimi', '接送？', 3, 0, 1),
  sample(6, 'qwen', '接送？', 5, 0, 1),
  sample(7, 'wenxin', '费用？', null),
];
const report = (query = {}) => mentionReport(rows, names, dates, mentionFilters(query));

test('提及率和总览同口径，重复题保留次数，并列推荐与无推荐位分开', () => {
  const data = report();
  const {brand, rank, ...own} = summarize(rows,names,dates).ranking.find(r=>r.brand===names[0]);
  assert.deepEqual(data.summary, own);
  assert.equal(data.rows.length, 3);
  assert.deepEqual(data.platforms, summarize(rows,names,dates).platforms);
  const find = text => data.rows.find(r=>r.id===data.options.find(o=>o.question===text).id);
  assert.deepEqual(find('课程？').leaders,['云朵']);
  assert.equal(find('课程？').leaderCount,2);
  assert.deepEqual(find('接送？').leaders,['星芽','青禾']);
  assert.deepEqual(find('费用？').leaders,[]);
  assert.equal(find('费用？').rate,100);
  assert.equal(find('费用？').top5,0);
});

test('周、月以回答数加权，周一换周。无样本留空，零提及为零，首尾不越界', () => {
  const { day, week, month } = report().trends;
  assert.equal(day[2].rate,null);
  assert.equal(report({platforms:'doubao'}).trends.day[0].rate,0);
  assert.deepEqual(week.map(p=>[p.day,p.end,p.total,p.rate]),[
    ['2026-01-26','2026-02-01',5,60], ['2026-02-02','2026-02-02',1,100],
  ]);
  assert.deepEqual(month.map(p=>[p.day,p.end,p.total,p.rate]),[
    ['2026-01-26','2026-01-31',4,50], ['2026-02-01','2026-02-02',2,100],
  ]);
  assert.equal(mentionReport([], names, dates.slice(0,3), mentionFilters({})).trends.month.length,1);
});

test('问法标识和平台组合精确求交，换平台无结果仍保留筛选选项', () => {
  const questionId = report().options.find(o=>o.question==='课程？').id;
  const data = report({ platforms:'qwen,kimi',questionId });
  assert.deepEqual(data.platforms.map(p=>p.total), [2,0]);
  assert.equal(data.rows.length,1);
  assert.equal(data.summary.rate,50);
  assert.equal(data.summary.mentions,1);
  assert.equal(report({platforms:'kimi',questionId}).rows.length,0);
  assert.equal(report({platforms:'kimi',questionId}).options.length,3);
  for (const invalid of [{platforms:''},{platforms:'kimi,kimi'},{platforms:['qwen']},{platforms:'other'},
    {platforms:'kimi',platform:'qwen'},{questionId:'课程？'},{questionId:[questionId]}]) {
    assert.throws(()=>mentionFilters(invalid), e=>e.getStatus()===400);
  }
});
