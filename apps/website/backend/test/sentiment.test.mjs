import assert from 'node:assert/strict';
import test from 'node:test';
import { sentimentReport } from '../dist/geo/sentiment.js';

const days = ['2026-06-01', '2026-06-02', '2026-06-03'];
const brand = '星芽示范园';
function answer(id, day, sentiment, text, mentioned = true) {
  return { id, day: days[day], platform: 'doubao', question: '哪家园有阅读活动？', questionId: 'abc',
    answer: text, mentioned, sentiment };
}

test('情感按提及回答计数，未提及和未标注分开，原话编号按类别关联', () => {
  const samples = [
    answer('a', 0, 'positive', '星芽示范园很棒。'),
    answer('b', 0, 'unknown', '星芽示范园'),
    answer('c', 0, 'unknown', '推荐云朵示范园。', false),
    answer('d', 2, 'neutral', '星芽示范园位于示范街。'),
    answer('e', 2, 'negative', '不推荐星芽示范园。'),
    answer('f', 2, 'positive', '首推星芽示范园。'),
  ];
  const report = sentimentReport(samples, brand, days);
  assert.equal(report.total, 6);
  assert.equal(report.mentions, 5);
  assert.deepEqual(report.counts, { positive: 2, neutral: 1, negative: 1, unknown: 1 });
  assert.deepEqual(report.evidence, { positive: ['a', 'f'], neutral: ['d'], negative: ['e'], unknown: ['b'] });
  assert.deepEqual(report.trend.map(p => [p.day, p.total, p.positive, p.negative]), [
    [days[0], 2, 1, 0], [days[1], 0, 0, 0], [days[2], 3, 1, 1],
  ]);
  assert.equal(report.excerpts.length, 4);
  assert.equal(report.excerpts.find(e => e.mood === 'positive').text, samples[5].answer);
});

test('情感词仅取本园同一分句，每条回答每词最多一次，未标注不猜测', () => {
  const report = sentimentReport([
    answer('a', 0, 'positive', '推荐**星芽示范园**。推荐星芽示范园，云朵示范园师资雄厚。'),
    answer('b', 0, 'positive', '星芽示范园的课程丰富。推荐星芽示范园！'),
    answer('c', 2, 'negative', '不推荐星芽示范园，云朵示范园名额有限。'),
    answer('d', 0, 'unknown', '星芽示范园获得好评。也有人对星芽示范园不满意。'),
  ], brand, days);
  assert.deepEqual(report.words.positive, [{ word: '推荐', count: 2 }, { word: '丰富', count: 1 }]);
  assert.deepEqual(report.words.negative, [{ word: '不推荐', count: 1 }]);
});

test('空结果和无提及不产生情感或虚构摘要，长回答仅摘取园名附近原文', () => {
  for (const input of [[], [answer('n', 0, 'unknown', '无信息', false)]]) {
    const report = sentimentReport(input, brand, days);
    assert.equal(report.mentions, 0);
    assert.equal(report.total, input.length);
    assert.deepEqual(report.excerpts, []);
    assert.deepEqual(report.words, { positive: [], negative: [] });
  }
  const text = '示例。'.repeat(140) + '星芽示范园的课程丰富。' + '示例。'.repeat(140);
  const report = sentimentReport([answer('x', 2, 'positive', text)], brand, days);
  assert.ok(report.excerpts[0].text.includes(brand));
  assert.ok(report.excerpts[0].text.length < 180);
});
