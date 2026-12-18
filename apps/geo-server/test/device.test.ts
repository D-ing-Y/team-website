import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { WebSocket } from 'ws';
import { Device } from '../backend/device.js';
import { failure } from '../../../packages/contracts/types.js';

const profile = 'a'.repeat(64);
const step = { key: 'fiction:1', resume: false };
const question = '虚构的星桥幼儿园如何安排活动？';
const result = {
  answer_status: 'completed', answer: '虚构回答', search_status: 'verified', search_evidence: 'source_panel',
  error: null, sources: [{ title: '示例', url: 'https://example.org', site: 'example.org' }],
};
const signal = () => AbortSignal.timeout(3000);
const status = (platform: string) => ({
  platform, transport: platform === 'qwen' ? 'quark' : 'native', state: 'ready', held: false, reason: null, ready: true,
});
type Request = { id: string; platform: string };
const respond = (ws: WebSocket, { id, platform }: Request, data?: unknown) =>
  ws.send(JSON.stringify({ id, platform, ok: data !== undefined, data }));

async function setup(t: TestContext) {
  const token = randomBytes(32).toString('hex');
  const device = new Device(createHash('sha256').update(token).digest('hex'));
  const server = createServer();
  device.bind(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { device.onModuleDestroy(); server.close(); });
  const url = 'ws://127.0.0.1:' + (server.address() as AddressInfo).port;
  const connect = (headers = {}, path = '/device/v1') =>
    new WebSocket(url + path, { headers: { authorization: 'Bearer ' + token, ...headers }, handshakeTimeout: 2000 });
  const open = async (platforms = ['doubao', 'qwen']) => {
    const client = connect();
    await once(client, 'open');
    const received: Request[] = [];
    client.on('message', frame => received.push(JSON.parse(frame.toString())));
    client.send(JSON.stringify({ type: 'pull', platforms }));
    // The pong is ordered after the registration frame on this connection.
    client.ping();
    await once(client, 'pong', { signal: signal() });
    const next = async () => {
      if (!received.length) await once(client, 'message', { signal: signal() });
      return received.shift()!;
    };
    return { client, received, next };
  };
  return { connect, open, workers: device.workers };
}

test('只允许独立设备凭证和指定升级路径，禁止网页来源和并发抢占', async t => {
  assert.throws(() => new Device('invalid'));
  const { connect, open, workers } = await setup(t);
  await assert.rejects(once(connect({ authorization: 'Bearer ' + profile }), 'open'), /403/);
  await assert.rejects(once(connect({ origin: 'https://example.org' }), 'open'), /403/);
  await assert.rejects(once(connect({}, '/device/v1?extra=1'), 'open'), /404/);
  const { client, next } = await open();
  await assert.rejects(once(connect(), 'open'), /409/);
  const ready = workers.ready('doubao', signal(), profile);
  respond(client, await next(), status('doubao'));
  assert.equal(await ready, true);
});

test('单连接跨平台并行，回执乱序、重复或传输模式不符都不会串题', async t => {
  const { open, workers } = await setup(t);
  const { client, received, next } = await open();
  assert.equal(await workers.ready('kimi', signal(), profile), false);
  assert.equal((await workers.ask('wenxin', question, signal(), profile, step)).error, 'worker_not_configured');
  assert.equal((await workers.ask('doubao', question, signal(), profile)).error, 'native_conflict');
  const pending = workers.ask('doubao', question, signal(), profile, step);
  const probe = workers.ready('qwen', signal(), profile);
  const ask = await next(), ready = await next();
  assert.notEqual(ask.id, ready.id);
  assert.deepEqual(ask, { id: ask.id, platform: 'doubao', op: 'ask', question, profile, continuation: step });
  assert.deepEqual(ready, { id: ready.id, platform: 'qwen', op: 'ready', profile });
  respond(client, ready, { ...status('qwen'), model: 'quick' });
  respond(client, ready, status('doubao'));
  respond(client, ask, { ...result, diagnostics: { mode: 'quick' } });
  assert.equal(await probe, true);
  assert.deepEqual(await pending, result);
  const openLive = workers.openLive('qwen', profile);
  const action = await next();
  assert.deepEqual(action, { id: action.id, op: 'takeover', platform: 'qwen', profile, action: 'open' });
  respond(client, action, { ...status('qwen'), transport: 'native' });
  assert.deepEqual(await openLive, { state: 'offline' });
  assert.equal(received.length, 0);
});

test('断线不重派，重连仅凭原轮次续读，旧连接回执无效', async t => {
  const { open, workers } = await setup(t);
  const first = await open();
  const submitted = workers.ask('qwen', question, signal(), profile, step);
  const original = await first.next();
  first.client.terminate();
  assert.equal((await submitted).error, 'send_uncertain');
  const second = await open();
  assert.equal((await workers.ask('qwen', question, signal(), profile, step)).error, 'send_uncertain');
  const resume = { ...step, resume: true };
  const read = workers.ask('qwen', question, signal(), profile, resume);
  const command = await second.next();
  assert.notEqual(command.id, original.id);
  assert.deepEqual(command, { id: command.id, platform: 'qwen', profile, op: 'ask', question, continuation: resume });
  respond(second.client, original, failure('needs_login'));
  respond(second.client, command, result);
  assert.deepEqual(await read, result);
  assert.equal(second.received.length, 0);
});

test('超时与异常均保留发送边界，只有明确未发的错误允许重试', async t => {
  const { open, workers } = await setup(t);
  const { client, next } = await open();
  const abort = new AbortController();
  const request = workers.ask('doubao', question, abort.signal, profile, step);
  const prior = await next();
  abort.abort();
  assert.equal((await request).error, 'send_uncertain');
  respond(client, prior, failure('worker_busy'));
  assert.equal((await workers.ask('doubao', question, signal(), profile, step)).error, 'send_uncertain');
  const attempt = () => workers.ask('doubao', question, signal(), profile, { ...step, key: 'next' });
  const busy = attempt();
  respond(client, await next(), failure('worker_busy'));
  assert.equal((await busy).error, 'worker_busy');
  const again = attempt();
  respond(client, await next());
  assert.equal((await again).error, 'send_uncertain');
  assert.equal((await attempt()).error, 'send_uncertain');
});

test('拒绝伪平台、重复声明及平台错配的响应', async t => {
  const { connect, open, workers } = await setup(t);
  for (const platforms of [['deepseek'], ['doubao','doubao']]) {
    const client = connect();
    await once(client, 'open');
    client.send(JSON.stringify({ type: 'pull', platforms }));
    await once(client, 'close', { signal: signal() });
  }
  const { client, next } = await open();
  const submitted = workers.ask('qwen', question, signal(), profile, step);
  respond(client, { ...await next(), platform: 'doubao' }, result);
  assert.equal((await submitted).error, 'send_uncertain');
  assert.equal(await workers.ready('qwen', signal(), profile), false);
});

test('无检索证据、异常链接或夹带额外控制字段的回包不能成为有效结果', async t => {
  const { open, workers } = await setup(t);
  const { client, next } = await open();
  for (const [i, changes] of [{ search_evidence: null }, { sources: [] }, { action: 'open' },
    { sources: [{ ...result.sources[0], url: 'file:///tmp/fixture' }] }].entries()) {
    const attempt = workers.ask('doubao', question, signal(), profile, { ...step, key: 'bad:' + i });
    respond(client, await next(), { ...result, ...changes });
    assert.equal((await attempt).answer_status, 'failed');
  }
});
