import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApi } from '../backend/api.js';
import { failure } from '../../../packages/contracts/types.js';
import { Vault } from '../backend/vault.js';
import { workerClient } from '../backend/worker-client.js';

const host = '127.0.0.1:3000';
const origin = 'http://' + host;
const alice = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const first = { key: 'alice-private-key', model: 'deepseek-flash' };
const second = { key: 'bob-private-key', model: 'profile-model' };
const apiToken = 'api-server-token';
const workerToken = 'worker-token';
const providerMessage = 'private-upstream-detail';

interface Options {
  method?: string;
  body?: unknown;
  workspace?: string | null;
  origin?: string | null;
  host?: string;
  authorization?: string;
}

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'geo-qa-site-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const secret = randomBytes(32).toString('hex');
  const vault = new Vault(dir, secret);
  const workers = workerClient(workerToken, { doubao: undefined, qwen: undefined, yuanbao: undefined });
  const calls: Request[] = [];
  const api = await createApi(apiToken, {
    timeoutMs: 2000, ready: async () => false, ask: async () => failure('unexpected_legacy_call'),
  }, {
    origin, vault, secret, workers,
    fetchImpl: async (input, init) => {
      const req = new Request(input, init);
      calls.push(req);
      if (req.headers.get('x-api-key') === second.key) {
        return new Response(providerMessage + second.key, { status: 429 });
      }
      return Response.json({
        type: 'message', stop_reason: 'end_turn',
        content: [{ type: 'text', text: '本地模拟回答' }],
      });
    },
  });
  await api.listen(0, '127.0.0.1');
  t.after(() => api.close());
  const url = await api.getUrl();

  // Use node:http to set an exact Host independently of the ephemeral loopback port.
  async function call(path: string, options: Options = {}) {
    const headers: Record<string, string> = {
      host: options.host ?? host, 'content-type': 'application/json',
    };
    if (options.origin !== null) headers.origin = options.origin ?? origin;
    if (options.workspace !== null) headers['X-Workspace'] = options.workspace ?? alice;
    if (options.authorization) headers.authorization = options.authorization;
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      const req = request(url + path, { method: options.method ?? 'GET', headers }, resolve);
      req.on('error', reject);
      req.end(JSON.stringify(options.body));
    });
    let raw = '';
    for await (const chunk of response.setEncoding('utf8')) raw += chunk;
    const wire = JSON.stringify(response.headers) + raw;
    for (const value of [first.key, second.key, apiToken, workerToken, secret, providerMessage, dir]) {
      assert.equal(wire.includes(value), false, 'Response leaked a secret or internal detail');
    }
    return { status: response.statusCode, headers: response.headers, body: JSON.parse(raw) };
  }

  async function poll(id: string, workspace: string) {
    for (let i = 0; i < 100; i++) {
      const response = await call('/site/runs/' + id, { workspace });
      assert.equal(response.status, 200);
      if (response.body.status === 'completed') return response.body;
      await delay(10);
    }
    assert.fail('Test run did not finish');
  }
  return { call, poll, calls, workers };
}

test('Site requires a trusted Host, same-origin writes and a valid workspace, independent of /v1', async t => {
  const { call, calls } = await fixture(t);
  for (const invalid of [
    { host: 'other.invalid:3000' }, { origin: 'https://other.invalid' }, { origin: 'null' },
    { workspace: null }, { workspace: alice.slice(1) }, { workspace: alice.toUpperCase() },
    { workspace: 'z'.repeat(64) }, { workspace: null, authorization: 'Bearer ' + apiToken },
  ]) {
    assert.equal((await call('/site/config', invalid)).status, 401);
  }
  for (const invalid of [null, 'http://127.0.0.1:3001', 'https://127.0.0.1:3000']) {
    const rejected = await call('/site/config/deepseek', { method: 'PUT', body: first, origin: invalid });
    assert.equal(rejected.status, 401);
  }
  assert.equal((await call('/site/config')).body.deepseek.configured, false);
  assert.equal((await call('/site/config', { origin: null })).status, 200);
  assert.equal((await call('/v1/runs', { method: 'POST', body: { questions: ['问题'] } })).status, 401);
  assert.equal((await call('/v1/runs/unknown')).status, 401);
  assert.equal(calls.length, 0);
});

test('Site config responses omit keys, reject invalid fields and isolate workspaces on deletion', async t => {
  const { call } = await fixture(t);
  const path = '/site/config/deepseek';
  const save = await call(path, { method: 'PUT', body: first });
  assert.equal(save.status, 200);
  assert.equal(save.headers['cache-control'], 'no-store');
  assert.deepEqual(save.body, {
    deepseek: { configured: true, model: first.model },
  });
  const other = await call('/site/config', { workspace: bob });
  assert.equal(other.body.deepseek.configured, false);
  const saved = await call(path, { method: 'PUT', workspace: bob, body: second });
  assert.deepEqual(saved.body.deepseek, { configured: true, model: second.model });
  const unsafe = await call(path, { method: 'PUT', body: { ...first, key: first.key + '\r\nX: leak' } });
  assert.equal(unsafe.status, 400);
  assert.equal((await call('/site/config/qwen', { method: 'PUT', body: first })).status, 400);
  assert.equal((await call('/site/config/doubao', { method: 'PUT', body: first })).status, 400);
  assert.equal((await call('/site/config/doubao', { method: 'DELETE' })).status, 400);
  assert.deepEqual((await call('/site/config')).body, save.body);
  const removed = await call(path, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.deepseek.configured, false);
  assert.deepEqual((await call('/site/config', { workspace: bob })).body, saved.body);
});

test('Site only runs chosen providers, preserves original prompts and hides other profiles’ results', async t => {
  const { call, calls, poll } = await fixture(t);
  const question = '  只问一个平台？\n保留第二行  ';
  const submit = (workspace: string, platforms = ['deepseek']) => call('/site/runs', {
    method: 'POST', workspace, body: { questions: [question], platforms },
  });
  assert.equal((await submit(alice)).status, 409);
  assert.equal((await submit(alice, [])).status, 400);
  assert.equal((await submit(alice, ['deepseek', 'deepseek'])).status, 400);
  assert.equal(calls.length, 0);
  for (const [workspace, credential] of [[alice, first], [bob, second]] as const) {
    const save = await call('/site/config/deepseek', { method: 'PUT', workspace, body: credential });
    assert.equal(save.status, 200);
    const accepted = await submit(workspace);
    assert.equal(accepted.status, 202);
    assert.equal(accepted.body.total, 1);
    const { run_id } = accepted.body;
    const run = await poll(run_id, workspace);
    assert.equal(run.finished, 1);
    assert.equal(run.results.length, 1);
    const [result] = run.results;
    assert.equal(result.platform, 'deepseek');
    assert.equal(result.question, question);
    if (workspace === alice) {
      assert.equal(result.answer, '本地模拟回答');
      assert.equal(result.answer_status, 'completed');
      assert.equal(result.search_status, 'unverified');
    } else {
      assert.equal(result.answer_status, 'failed');
      assert.equal(result.error, 'http_429');
    }
    const forbidden = await call('/site/runs/' + run_id, { workspace: workspace === alice ? bob : alice });
    assert.equal(forbidden.status, 404);
    assert.equal(JSON.stringify(forbidden.body).includes('本地模拟回答'), false);
    assert.equal((await call('/v1/runs/' + run_id, { authorization: 'Bearer ' + apiToken })).status, 404);
    assert.equal(calls.length, 1);
    const request = calls.pop()!;
    assert.equal(request.url, 'https://api.deepseek.com/anthropic/v1/messages');
    assert.equal(request.headers.get('x-api-key'), credential.key);
    const body = await request.json();
    assert.equal(body.model, credential.model);
    assert.deepEqual(body.messages, [{ role: 'user', content: question }]);
  }
});

test('Site binds login and test calls to one private worker profile and prevents mid-run changes', async t => {
  const { call, calls, poll, workers } = await fixture(t);
  const profiles: (string | undefined)[] = [];
  workers.login = async (_platform, profile) => { profiles.push(profile); return { state: 'ready' }; };
  workers.status = async (_platform, _signal, profile) => {
    profiles.push(profile);
    return { state: 'ready' };
  };
  workers.ready = async (_platform, _signal, profile) => { profiles.push(profile); return true; };
  let resume!: () => void;
  const hold = new Promise<void>(resolve => { resume = resolve; });
  t.after(() => resume());
  workers.ask = async (_platform, _question, _signal, profile) => {
    profiles.push(profile);
    await hold;
    return failure('test_worker_failure');
  };

  const login = '/site/login/qwen';
  assert.equal((await call(login, { method: 'POST', body: { action: 'start', profile: bob } })).status, 400);
  assert.equal((await call(login, { method: 'POST', body: { action: 'start' } })).status, 200);
  assert.equal((await call(login)).body.state, 'ready');
  const submit = () => call('/site/runs', {
    method: 'POST', body: { platforms: ['qwen'], questions: ['本地验证'] },
  });
  const run = await submit();
  assert.equal(run.status, 202);
  assert.equal((await submit()).status, 409);
  assert.equal((await call(login, { method: 'POST', body: { action: 'disconnect' } })).status, 409);
  assert.equal((await call('/site/config/deepseek', { method: 'PUT', body: first })).status, 409);
  assert.equal((await call('/site/config/deepseek', { method: 'DELETE' })).status, 409);
  resume();
  const result = await poll(run.body.run_id, alice);
  assert.equal(result.results[0].platform, 'qwen');
  assert.equal(result.results[0].error, 'test_worker_failure');
  assert.equal(calls.length, 0);
  assert.equal(new Set(profiles).size, 1);
  assert.match(profiles[0] ?? '', /^[a-f0-9]{64}$/);
  assert.notEqual(profiles[0], alice);
  await call(login, { workspace: bob });
  assert.notEqual(profiles.at(-1), profiles[0]);
});

test('Site uses only the Doubao browser worker, with no fallback if offline', async t => {
  const { call, calls, workers, poll } = await fixture(t);
  const submit = () => call('/site/runs', {
    method: 'POST', body: { platforms: ['doubao'], questions: ['  原文  '] },
  });
  assert.equal((await call('/site/login/doubao')).body.state, 'offline');
  assert.equal((await submit()).status, 409);
  const events: string[] = [];
  workers.login = async (p, _profile, command) => {
    events.push(p + ':' + command.action);
    return { state: 'ready' };
  };
  workers.ready = async p => p === 'doubao';
  workers.ask = async (p, question) => {
    events.push(p + ':' + question);
    return failure('browser_session_ended');
  };
  const started = await call('/site/login/doubao', { method: 'POST', body: { action: 'start' } });
  assert.equal(started.body.state, 'ready');
  const accepted = await submit();
  assert.equal(accepted.status, 202);
  const result = await poll(accepted.body.run_id, alice);
  assert.equal(result.results[0].channel, 'consumer_web');
  assert.equal(result.results[0].error, 'browser_session_ended');
  assert.deepEqual(events, ['doubao:start', 'doubao:  原文  ']);
  assert.equal(calls.length, 0);
});
