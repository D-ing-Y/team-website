import test from 'node:test';
import assert from 'node:assert/strict';
import { citationReport } from '../dist/geo/citations.js';

const link = (url, title = '', site = '') => ({ url, title, site });
const sample = (id, citations = [], sources = [], question = '入园费用是多少？') =>
  ({ id, questionId: 'id-' + question, question, citations, sources, answer: '不应传入分析报告的全文' });

test('正文与候选独立统计，按回答和 URL 去重，保留文章标题与证据编号', () => {
  const first = 'https://www.example.org/a';
  const second = 'https://www.example.org/a?v=2';
  const data = citationReport([
    sample('a', [link(first + '#top'), link(first), link(second)]),
    sample('b', [link(first)], [link(first, '星芽公告', '星芽晚报'), link(first + '#part')]),
    sample('c', [], [link('https://example.org/b')], '报名流程？'),
    sample('d'),
  ]);
  assert.equal(data.total, 4);
  assert.equal(data.citations.total, 3);
  assert.deepEqual(data.citations.articles[0], {
    url: first, site: '星芽晚报', title: '星芽公告', domain: 'example.org', ids: ['a', 'b'],
  });
  assert.equal(data.citations.articles[1].url, second);
  assert.equal(data.sources.total, 2);
  assert.deepEqual(data.sources.articles.find(item => item.url === first).ids, ['b']);
  assert.deepEqual(data.questions.map(q => [q.intent, q.ids]), [
    ['费用与预算', ['a', 'b', 'd']], ['招生与入园', ['c']],
  ]);
  assert.ok(!JSON.stringify(data).includes('不应传入分析报告的全文'));
});

test('无正文引用仍可查看候选来源，忽略凭证链接、不安全协议和无效地址', () => {
  const invalid = ['javascript:alert(0)', 'file:///read', 'https://guest@example.com', '/relative', ''].map(x => link(x));
  const data = citationReport([sample('a', invalid, [...invalid, link('https://news.example.com')])]);
  assert.deepEqual(data.citations, { total: 0, articles: [] });
  assert.deepEqual(data.sources.articles.map(a => a.domain), ['news.example.com']);
  assert.equal(data.sources.total, 1);
  assert.deepEqual(citationReport([]), {
    total: 0, questions: [], citations: { total: 0, articles: [] }, sources: { total: 0, articles: [] },
  });
});
