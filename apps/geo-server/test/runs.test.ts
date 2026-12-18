import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { Runs, boundedAsk } from '../backend/runs.js';
import { failure, type Outcome, type Platform } from '../../../packages/contracts/types.js';

const answer = (text: string): Outcome => ({
  answer: text, answer_status: 'completed', search_evidence: null, search_status: 'unverified',
  error: null, sources: [],
});

async function until(check: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await wait(5);
  }
  assert.fail('condition was never reached');
}

test('跨批次按平台串行，四家可同时执行，失败不阻塞或重发', async t => {
  let peak = 0;
  const active = new Set<Platform>();
  const seen: Record<string, string[]> = {};
  let overlap = false;
  const runs = new Runs({
    timeoutMs: 1_000,
    ready: async () => true,
    ask: async (p, q) => {
      if (active.has(p)) overlap = true;
      active.add(p);
      peak = Math.max(peak, active.size);
      (seen[p] ??= []).push(q);
      await wait(5);
      active.delete(p);
      if (p === 'qwen' && q === 'B') throw new Error('must stay private');
      return answer(q);
    },
  });
  t.after(() => runs.onModuleDestroy());
  const { run_id: a } = runs.submit(['A', 'B']);
  const { run_id: b } = runs.submit(['C']);
  await until(() => runs.get(b)?.status === 'completed');
  assert.equal(overlap, false);
  assert.equal(peak, 4);
  for (const list of Object.values(seen)) assert.deepEqual(list, ['A', 'B', 'C']);
  const first = runs.get(a)!;
  assert.equal(first.finished, 8);
  assert.equal(first.results.filter(item => item.answer_status === 'completed').length, 7);
  assert.equal(first.results[6].error, 'request_failed');
  assert.equal(runs.get(b)?.finished, 4);
});

test('登录恢复仅继续未发出的题，发送后触发验证不重发，其他平台照常完成', async t => {
  let loggedIn = false;
  let probes = 0;
  const sent: string[] = [];
  const runs = new Runs({
    timeoutMs: 1_000, pollMs: 5,
    ready: async () => { probes++; return loggedIn; },
    ask: async (p, q) => {
      if (p !== 'qwen') return answer(q);
      if (!loggedIn) return failure('needs_login', 'needs_login');
      sent.push(q);
      if (q === 'B') {
        loggedIn = false;
        return failure('login_after_send', 'needs_login');
      }
      return answer(q);
    },
  });
  t.after(() => runs.onModuleDestroy());
  const { run_id: id } = runs.submit(['A', 'B', 'C']);
  await until(() => probes > 1 && runs.get(id)?.finished === 9);
  assert.deepEqual(runs.get(id)?.paused_platforms, ['qwen']);
  assert.deepEqual(sent, []);
  assert.equal(runs.get(id)?.results[2].error, 'needs_login');
  loggedIn = true;
  await until(() => runs.get(id)?.finished === 11);
  assert.deepEqual(sent, ['A', 'B']);
  assert.equal(runs.get(id)?.results[6].error, 'login_after_send');
  loggedIn = true;
  await until(() => runs.get(id)?.status === 'completed');
  assert.deepEqual(sent, ['A', 'B', 'C']);
  assert.equal(runs.get(id)?.results.length, 12);
  assert.equal(runs.get(id)?.finished, 12);
});

test('完成后才启动过期倒计时，关闭服务清空内存', async () => {
  const runs = new Runs({
    ask: async () => { await wait(60); return answer('ok'); },
    ready: async () => true, timeoutMs: 500, ttlMs: 20,
  });
  const { run_id: id } = runs.submit(['题']);
  await wait(30);
  assert.equal(runs.get(id)?.status, 'running');
  await until(() => runs.get(id)?.status === 'completed');
  await until(() => runs.get(id) === undefined);
  const { run_id: second } = runs.submit(['题']);
  runs.onModuleDestroy();
  assert.equal(runs.get(second), undefined);
});

test('豆包按网页会话暂停，登录后只发送一次原文', async t => {
  let loggedIn = false;
  const sent: string[] = [];
  const runs = new Runs({
    timeoutMs: 1000, pollMs: 5,
    ready: async platform => platform === 'doubao' && loggedIn,
    ask: async (platform, question) => {
      if (!loggedIn) return failure('needs_login', 'needs_login');
      sent.push(platform + ':' + question);
      return answer(question);
    },
  });
  t.after(() => runs.onModuleDestroy());
  const { run_id: id } = runs.submit(['原文'], ['doubao']);
  await until(() => runs.get(id)?.paused_platforms.includes('doubao') === true);
  assert.equal(runs.get(id)?.finished, 0);
  loggedIn = true;
  await until(() => runs.get(id)?.status === 'completed');
  assert.equal(runs.get(id)?.results[0].channel, 'consumer_web');
  assert.deepEqual(sent, ['doubao:原文']);
});

test('截止后到达的正文只能记为片段，忽略中止信号的操作也会结束等待', async () => {
  const stop = new AbortController();
  const result = await boundedAsk(async signal => {
    await new Promise<void>(done => signal.addEventListener('abort', () => done()));
    return answer('内容');
  }, 20, stop.signal);
  assert.deepEqual(result, { ...answer('内容'), answer_status: 'partial', error: 'timeout' });
  const hang = await boundedAsk(() => new Promise(() => {}), 20, stop.signal);
  assert.equal(hang.error, 'timeout');
});
