import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import SwaggerParser from '@apidevtools/swagger-parser';
import { createApi } from '../backend/api.js';
import { openapi } from '../backend/openapi.js';
import { failure, runSchema } from '../../../packages/contracts/types.js';
import { workerClient } from '../backend/worker-client.js';
import { createWorker } from '../backend/worker-http.js';

test('OpenAPI 3.0.3 静态文件和在线契约保持一致', async () => {
  const file = JSON.parse(await readFile(new URL('../openapi.json', import.meta.url), 'utf8'));
  assert.deepEqual(file, openapi);
  await SwaggerParser.validate('openapi.json');
  assert.deepEqual(file.paths['/site/config/{platform}'].put.parameters[0].schema.enum, ['deepseek']);
  assert.deepEqual(file.paths['/site/config/{platform}'].delete.parameters[0].schema.enum, ['deepseek']);
  assert.deepEqual(file.paths['/site/login/{platform}'].post.parameters[0].schema.enum, ['doubao', 'yuanbao', 'qwen']);
});

test('HTTP API 验证鉴权、输入边界、不改写问题、404 和 202', async t => {
  const sent: string[] = [];
  const api = await createApi('test-api', {
    timeoutMs: 2000, ready: async () => true,
    ask: async (_, q) => { sent.push(q); return failure('test'); },
  });
  await api.listen(0, '127.0.0.1');
  t.after(() => api.close());
  const host = await api.getUrl();
  const headers = { 'content-type': 'application/json', authorization: 'Bearer test-api' };
  const post = (body: unknown) => fetch(host + '/v1/runs', {
    headers, method: 'POST', body: JSON.stringify(body),
  });
  assert.equal((await fetch(host + '/health')).status, 200);
  assert.equal((await fetch(host + '/v1/runs', { method: 'POST' })).status, 401);
  assert.equal((await fetch(host + '/v1/runs/no', { headers: { authorization: 'Bearer test-xyz' } })).status, 401);
  assert.equal((await fetch(host + '/v1/runs/no', { headers })).status, 404);
  assert.deepEqual(await (await fetch(host + '/openapi.json', { headers })).json(), openapi);
  for (const questions of [[], [' '], [null], ['ok', 1], '文本', Array(11).fill('题')]) {
    assert.equal((await post({ questions })).status, 400);
  }
  assert.equal((await post({ questions: ['题'], platform: 'qwen' })).status, 400);
  assert.deepEqual(sent, []);
  const q = '  保留原文？\n第二行  ';
  const r = await post({ questions: [q] });
  assert.equal(r.status, 202);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const run = await r.json();
  assert.equal(run.total, 4);
  assert.deepEqual(sent, [q, q, q, q]);
  const result = runSchema.parse(await (await fetch(host + '/v1/runs/' + run.run_id, { headers })).json());
  assert.deepEqual(result.results.map(item => [item.platform, item.channel]), [
    ['doubao', 'consumer_web'], ['yuanbao', 'consumer_web'], ['qwen', 'consumer_web'], ['deepseek', 'official_api'],
  ]);
});

test('浏览器服务拒绝错配平台和错误密钥，外部 API 不能传入任意网址', async t => {
  const app = await createWorker('test-worker', {
    platform: 'qwen', ready: async () => true, ask: async () => failure('needs_login', 'needs_login'),
  });
  await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const url = await app.getUrl();
  const urls = { doubao: url, qwen: url, yuanbao: url };
  const client = workerClient('test-worker', urls);
  const signal = AbortSignal.timeout(2000);
  assert.equal(await client.ready('qwen', signal), true);
  assert.equal(await client.ready('yuanbao', signal), false);
  assert.equal(await client.ready('doubao', signal), false);
  assert.equal((await client.ask('doubao', '原文', signal)).error, 'worker_http_400');
  assert.equal((await client.ask('qwen', '原文', signal)).answer_status, 'needs_login');
  assert.equal((await client.ask('yuanbao', '原文', signal)).error, 'worker_http_400');
  assert.equal((await workerClient('wrong', urls).ask('qwen', '原文', signal)).error, 'worker_http_401');
  const unsafe = await fetch(url + '/ask', { method: 'POST', body: JSON.stringify({
    platform: 'qwen', question: '原文', url: 'https://example.com',
  }), headers: { 'content-type': 'application/json', authorization: 'Bearer test-worker' } });
  assert.equal(unsafe.status, 400);
});
