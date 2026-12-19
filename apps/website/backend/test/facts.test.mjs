import test from 'node:test';
import assert from 'node:assert/strict';
import { encode } from '../dist/content.js';
import { factReport } from '../dist/geo/facts.js';

const brand = '星雨示范园';
const sample = (answer, id = 'sample', platform = 'doubao') =>
  ({ id, day: '2026-01-01', platform, answer, question: '介绍一下这所园。', mentioned: true });
const entry = (kind, values) => ({ kind, values, image: 'none', alt: '' });
function page(path, items, options = {}) {
  const { title, body } = encode({ title: '演示栏目', paragraphs: [],
    guide: { visible: true, demo: false, items, ...options } });
  return { path, title, body };
}
const contact = entry('contact', { name: '主园', phone: '0000-12345678', address: '星雨路甲一号' });
const pages = [
  page('/visit', [contact]),
  page('/about', [entry('identity', { name: brand, founded: '2006年9月' }),
    entry('mission', { name: '游戏启蒙', text: '在游戏中学习。' })]),
  page('/programs', [entry('class', { name: '托班' })]),
];

test('只比较本园紧邻的明确事实，电话号码格式、年份和理念按结构化资料核对', () => {
  const data = factReport([
    sample('**星雨示范园**：联系电话：0000 12345678，地址位于星雨路乙二号，创办于2006年。星雨示范园的教育理念是“在游戏中学习”。星雨示范园开设托班。'),
  ], brand, pages);
  assert.equal(data.matched, 4);
  assert.equal(data.comparable, 5);
  assert.equal(data.score, 80);
  const address = data.items.find(item => item.label === '园所地址');
  assert.deepEqual(address.official, ['星雨路甲一号']);
  assert.equal(address.claims[0].status, 'review');
  assert.equal(address.claims[0].id, 'sample');
});

test('同一回答每个信息点只计一次，冲突、否定均需核对，保留不同平台依据', () => {
  const data = factReport([
    sample('星雨示范园提供托育服务。星雨示范园提供托育服务。'),
    sample('星雨示范园暂无托班。星雨示范园电话0000-12345678。星雨示范园电话0000-12345670。', 'other', 'kimi'),
  ], brand, pages);
  assert.deepEqual([data.matched, data.comparable, data.score], [1, 3, 33.3]);
  const nursery = data.items.find(item => item.label === '托育服务');
  assert.deepEqual(nursery.claims.map(c => [c.platform, c.status]), [['doubao', 'matched'], ['kimi', 'review']]);
  assert.equal(data.items.find(item => item.label === '联系电话').claims[0].status, 'review');
});

test('无可比资料时不评分，隐藏、演示、错园、无关栏目及旧版段落不进入对照', () => {
  for (const docs of [
    [], [page('/visit', [contact], { demo: true })], [page('/visit', [contact], { visible: false })],
    [page('/visit', [contact]), page('/about', [entry('identity', { name: '其他示范园' })])],
    [page('/elsewhere', [contact])],
    [{ path: '/admissions', title: '示例简章', body: { blocks: [{ type: 'paragraph', text: '联系电话 0000-12345678' }] } }],
  ]) {
    const data = factReport([sample('星雨示范园联系电话：0000-12345678。')], brand, docs);
    assert.equal(data.score, null);
    assert.equal(data.comparable, 0);
    assert.deepEqual(data.items[0].official, []);
    assert.equal(data.items[0].claims[0].status, 'missing');
  }
});

test('其他机构、参观地点、疑问和未提及的回答不生成园所信息差', () => {
  assert.deepEqual(factReport([
    sample('星雨示范园组织参观星光科技馆，地址是星河路二号。联系电话：0000-12345678。'),
    sample('星雨示范园和月芽示范园位于晴空路1号。月芽示范园联系电话：0000-11112222。'),
    sample('星雨示范园开设托班吗？星雨示范园地址可能在星河路。'),
    { ...sample('星雨示范园电话0000-12345678。'), mentioned: false },
  ], brand, pages), { matched: 0, comparable: 0, score: null, items: [] });
});

test('本园标题只关联紧随的资料行，遇到其他主体即停止，官网未披露的项目不影响分母', () => {
  const data = factReport([sample('### 星雨示范园\n- 地址位于星雨路甲一号\n- 设有托班\n### 晴云示范园\n- 电话0000-11112222')], brand, [pages[0]]);
  assert.deepEqual([data.matched, data.comparable, data.score], [1, 1, 100]);
  assert.deepEqual(data.items.map(i => [i.label, i.claims[0].status]), [['园所地址', 'matched'], ['托育服务', 'missing']]);
});
