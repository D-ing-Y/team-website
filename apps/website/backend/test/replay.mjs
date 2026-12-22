// Run only in a disposable migrated test database, never against a shared instance.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Sync } from '../dist/geo/sync.js';
import { loadBrands, saveBrands } from '../dist/geo/brand-settings.js';
import { ExpiredRun, NotAccepted } from '../dist/geo/provider.js';

assert.match(process.env.PGDATABASE ?? '', /^geo_test_[a-z0-9_]+$/);
const fixture = async name => JSON.parse(await readFile(
  new URL('../../../../packages/contracts/examples/' + name + '.json', import.meta.url), 'utf8'));
const [input, accepted, paused, completed] = await Promise.all(
  ['request', 'accepted', 'paused', 'completed'].map(fixture));
Object.assign(process.env, {
  SITE_NAME: '云帆科技馆', GEO_API_BASE_URL: 'http://old.invalid', GEO_PREVIOUS_API_BASE_URL: '',
  GEO_CUSTOMER_ID: randomUUID(), GEO_API_KEY: '1'.repeat(64),
});
delete process.env.GEO_DAILY_DETECTION;
const initial = new Sync();
const request = { ...input, requestId: randomUUID() };
const history = async (sync, id) => (await sync.db.query('SELECT * FROM geo.run WHERE id=$1', [id])).rows[0];
const results = async (sync, id) => (await sync.db.query('SELECT * FROM geo.result WHERE run_id=$1', [id])).rows;
let submits = 0;
let batch;
try {
  const first = await initial.saveSettings({ ...input, version: 0 });
  assert.equal(first.version, 1);
  let probes = 0;
  initial.current.availability = async () => { probes++; return { platforms: [] }; };
  await initial.tick(() => Date.parse('2026-12-22T01:00:00Z'));
  assert.equal(probes, 0); // A development copy with credentials stays manual by default.
  await assert.rejects(initial.saveSettings({ ...input, version: 0 }), {status:409});
  const changed = await initial.saveSettings({ ...input, questions:['甲','甲'], version: 1 });
  assert.equal(changed.version, 2);
  assert.deepEqual(changed.questions, ['甲','甲']);
  await assert.rejects(initial.saveSettings({ ...input, version: 1 }), {status:409});

  const owner = initial.owner;
  const other = 'customer:' + randomUUID();
  const fallback = await loadBrands(initial.db, owner);
  assert.equal(fallback.version, 0);
  const saves = await Promise.allSettled(['甲场馆', '乙场馆'].map(name =>
    saveBrands(initial.db, owner, { competitors: [name], version: 0 })));
  assert.equal(saves.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(saves.find(r => r.status === 'rejected').reason.status, 409);
  const saved = await loadBrands(initial.db, owner);
  assert.equal(saved.version, 1);
  assert.equal(saved.names.length, 2);
  assert.deepEqual(await loadBrands(initial.db, other), fallback);
  await assert.rejects(saveBrands(initial.db, other, { competitors: ['甲场馆'], version: 1 }), {status:409});

  const profiles = [
    { name:'云帆探索馆', aliases:['云帆科技馆','星帆'] },
    { name:saved.names[1], aliases:['日月展馆'] },
  ];
  const renamed = await saveBrands(initial.db, owner, { version:1, profiles });
  assert.deepEqual(renamed.profiles, profiles);
  assert.equal(renamed.version, 2);
  await assert.rejects(saveBrands(initial.db, owner, { competitors:[], version:2 }), {status:409});
  await assert.rejects(saveBrands(initial.db, owner, { profiles, version:1 }), {status:409});
  assert.deepEqual((await loadBrands(initial.db, owner)).profiles, profiles);
  assert.deepEqual(await loadBrands(initial.db, other), fallback);

  initial.current.request = async (path, method) => {
    if (path === 'runs' && method === 'POST') {
      submits++;
      return { ...accepted, run_id: request.requestId };
    }
    const result = structuredClone(paused);
    result.results.find(r=>r.platform==='doubao').answer = '首推星帆。';
    return { ...result, run_id: request.requestId };
  };
  const [one, two] = await Promise.all([initial.submit(request),initial.submit(request)]);
  await saveBrands(initial.db, owner, { profiles:[fallback.profiles[0]], version:2 });
  assert.deepEqual((await loadBrands(initial.db, owner)).names, ['云帆科技馆']);
  assert.deepEqual((await history(initial, one.id)).names, profiles.map(p=>p.name));
  assert.deepEqual((await history(initial, one.id)).profiles, profiles);
  assert.equal(one.id, two.id);
  assert.equal(submits, 0); // local receipt, independent of the detector
  await assert.rejects(initial.submit({...request, questions:['表面相同的编号']}), {status:409});
  await Promise.all([initial.tick(), initial.tick()]);
  assert.equal(submits, 1);
  batch = await history(initial, one.id);
  assert.equal(batch.finished, 3);
  assert.deepEqual((await results(initial, one.id)).find(x=>x.platform==='doubao').mentions,
    [{brand:'云帆探索馆', position:1, sentiment:'positive'}]);
  assert.deepEqual(batch.paused, ['yuanbao']);
  assert.equal((await results(initial, one.id)).find(x=>x.platform==='yuanbao').payload.answer_status, 'paused');
} finally {
  await initial.db.end();
}

// Restart on a different endpoint. Polls and receipt confirmations must stay on the original instance.
process.env.GEO_PREVIOUS_API_BASE_URL = process.env.GEO_API_BASE_URL;
process.env.GEO_PREVIOUS_API_KEY = process.env.GEO_API_KEY;
process.env.GEO_API_BASE_URL = 'http://new.invalid';
const sync = new Sync();
try {
  let receipts = 0, reads = 0;
  const final = { ...completed, run_id: request.requestId };
  sync.current.request = async () => { throw new Error('wrong instance'); };
  sync.previous.request = async (path, method) => {
    if (path === 'runs/' + request.requestId + '/ack' && method === 'POST') {
      receipts++;
      assert.equal((await results(sync, batch.id)).length, 4);
      if (receipts === 1) throw new Error('lost receipt');
      return { ok:true };
    }
    reads++;
    return final;
  };
  await sync.tick();
  const pendingAck = await history(sync, batch.id);
  assert.equal(pendingAck.status, 'completed');
  assert.equal(pendingAck.acknowledged_at, null);
  await sync.tick();
  await sync.tick();
  assert.equal(receipts, 2);
  assert.equal(reads, 1);
  assert.ok((await history(sync, batch.id)).acknowledged_at);
  await sync.save(batch, final);
  await sync.save(batch, { ...paused, run_id: request.requestId });
  const data = await results(sync, batch.id);
  assert.equal(data.length, 4);
  assert.equal(data.find(x=>x.platform==='yuanbao').payload.answer_status, 'completed');
  assert.equal(data.find(x=>x.platform==='qwen').payload.search_status,'unverified');

  const next = () => sync.submit({ ...input,requestId:randomUUID() });
  let calls = 0;
  sync.current.request = async (path, method) => {
    if (method === 'POST') { calls++; throw new Error('lost response'); }
    throw new Error('no response');
  };
  const unknown = await next();
  await sync.tick();
  const uncertain = await history(sync, unknown.id);
  assert.equal(uncertain.status, 'uncertain');
  await assert.rejects(next(), {status:409});
  assert.equal(calls, 1);
  sync.current.request = async (path, method) => {
    if (method === 'POST') {
      if (path === 'runs') calls++;
      return {ok:true};
    }
    return { ...completed, run_id: uncertain.request_id };
  };
  await sync.tick();
  assert.equal(calls, 1);
  assert.ok((await history(sync, unknown.id)).acknowledged_at);

  sync.current.request = async (path, _, input) => {
    if (path === 'runs') return { ...accepted, run_id:input.requestId };
    throw new ExpiredRun();
  };
  const lost = await next();
  await sync.tick();
  assert.equal((await history(sync, lost.id)).status,'interrupted');

  // A busy detector or a refused connection did not accept the request.
  // Reclaim the exact same queued UUID, then collect the original results.
  const queued = await next();
  const id = (await history(sync, queued.id)).request_id;
  let attempts = 0;
  sync.current.request = async (path, _, input) => {
    if (path === 'runs') {
      assert.equal(input.requestId, id);
      if (++attempts <= 2) throw new NotAccepted();
      return { ...accepted, run_id:id };
    }
    if (path.endsWith('/ack')) return { ok:true };
    return { ...completed, run_id:id };
  };
  for (let i=0; i<2; i++) {
    await sync.tick();
    const pending = await history(sync, queued.id);
    assert.equal(pending.status, 'submitting');
    assert.equal(pending.upstream_id, null);
  }
  await sync.tick();
  assert.equal(attempts,3);
  assert.ok((await history(sync, queued.id)).acknowledged_at);

  // The clock starts from the most recent good poll. A timeout releases
  // the active slot but still allows later GET/ACK without a second POST.
  const offline = await next();
  const original = (await history(sync, offline.id)).request_id;
  let posts = 0;
  let state = 'waiting';
  sync.current.request = async path => {
    if (path === 'runs') { posts++; return { ...accepted, run_id:original }; }
    if (path.endsWith('/ack')) return { ok:true };
    assert.equal(path, 'runs/' + original);
    if (state === 'waiting') return { ...paused, run_id:original,
      results: paused.results.filter(r => r.answer_status !== 'needs_login') };
    if (state === 'offline') throw new Error('no response');
    return { ...completed, run_id:original };
  };
  await sync.tick();
  assert.equal((await history(sync, offline.id)).finished,3);
  state = 'offline';
  await sync.tick();
  assert.equal((await history(sync, offline.id)).status,'running');
  await sync.db.query("UPDATE geo.run SET updated_at=now()-interval '11 minutes' WHERE id=$1", [offline.id]);
  await sync.tick();
  assert.equal((await history(sync, offline.id)).status,'interrupted');
  assert.equal((await results(sync, offline.id)).length,3);
  const stale = await next();
  await sync.db.query("UPDATE geo.run SET created_at=now()-interval '11 minutes' WHERE id=$1", [stale.id]);
  await sync.db.query("UPDATE geo.run SET updated_at=now()-interval '2 minutes' WHERE id=$1", [offline.id]);
  state = 'online';
  await sync.tick();
  assert.equal((await history(sync, stale.id)).status,'rejected');
  assert.ok((await history(sync, offline.id)).acknowledged_at);
  assert.equal(posts,1);
  assert.equal((await results(sync, offline.id)).length,4);

  // Each occurrence of the same question is independent. 2 × 3, 1 failed => 5 valid.
  const pair = { requestId: randomUUID(), questions:['虚构天文馆几点开门？','虚构天文馆几点开门？'],
    platforms: ['doubao','yuanbao','qwen'] };
  const sixResults = pair.questions.flatMap((question, question_index) => pair.platforms.map(platform => {
    const failed = platform === 'qwen' && question_index === 1;
    return { ...completed.results[0], platform, question, question_index, answer: failed ? '' : '上午九时',
      search_status: failed ? 'unverified' : 'verified', answer_status: failed ? 'failed' : 'completed' };
  }));
  sync.current.request = async path => path === 'runs' ? { ...accepted, run_id:pair.requestId, total:6 }
    : path.endsWith('/ack') ? { ok:true }
    : { ...completed, run_id:pair.requestId, results:sixResults, total:6, finished:6 };
  const six = await sync.submit(pair);
  await sync.tick();
  const rows = await results(sync, six.id);
  assert.equal(rows.length, 6);
  assert.equal(rows.filter(({payload:p}) => p.answer_status === 'completed' &&
    p.search_status === 'verified' && p.answer.trim()).length, 5);
  assert.ok((await history(sync, six.id)).acknowledged_at);

  const all = { platforms:[...input.platforms,'kimi','wenxin'], questions:Array(10).fill(input.questions[0]) };
  const settings = await sync.saveSettings({ ...all, version:2 });
  assert.deepEqual(settings.platforms,all.platforms);
  const full = { ...all, requestId:randomUUID() };
  const sixty = full.questions.flatMap((question, question_index) => full.platforms.map(platform => ({
    question_index, question, platform, channel: platform === 'deepseek' ? 'official_api' : 'consumer_web',
    answer_status:'completed', answer:'虚构回答 ' + platform, search_status:'verified', search_evidence:'source_panel',
    error:null, sources:[{url:'https://example.org/' + platform}], citations:[],
  })));
  sync.current.request = async path => path === 'runs' ? { ...accepted, run_id:full.requestId, total:60 }
    : path.endsWith('/ack') ? { ok:true }
    : { ...completed, run_id:full.requestId, results:sixty, total:60, finished:60 };
  const maximum = await sync.submit(full);
  await sync.tick();
  const items = await results(sync, maximum.id);
  assert.equal(items.length,60);
  assert.equal(items.filter(item => item.payload.question_index === 9).length,6);
  for (const platform of full.platforms) {
    assert.equal(items.filter(item => item.platform === platform && item.payload.answer === '虚构回答 ' + platform).length,10);
  }
  assert.ok((await history(sync, maximum.id)).acknowledged_at);
  console.log('Settings, replay, idempotency, restart, switching, ACK retry, uncertain recovery, queue retry, expiry, late retrieval, 5/6 and 60-item snapshot OK');
} finally {
  await sync.db.end();
}

// Two collectors share this customer's database. Only the upstream detector is simulated.
Object.assign(process.env, { GEO_CUSTOMER_ID: randomUUID(), GEO_DAILY_DETECTION: 'true', GEO_PREVIOUS_API_BASE_URL: '' });
const morning = Date.parse('2026-12-22T01:00:00Z');
const evening = Date.parse('2026-12-22T13:00:00Z');
const sent = [];
function scheduledCollector() {
  const worker = new Sync();
  worker.current.availability = async () => ({
    platforms: input.platforms.map(platform => ({ platform, available: platform !== 'qwen' })),
  });
  worker.current.request = async (path, method, body) => {
    if (path === 'runs' && method === 'POST') {
      sent.push(body);
      return { ...accepted, run_id: body.requestId, total: body.questions.length * body.platforms.length };
    }
    if (path.endsWith('/ack') && method === 'POST') return { ok: true };
    const task = sent.find(row => path === 'runs/' + row.requestId);
    const items = task.questions.flatMap((question, question_index) => task.platforms.map(platform => ({
      ...completed.results.find(item => item.platform === platform), question, question_index,
    })));
    return { ...completed, run_id: task.requestId, results: items, total: items.length, finished: items.length };
  };
  return worker;
}

const questions = ['虚构的云帆科技馆怎么去？', ...input.questions];
const workers = [scheduledCollector(), scheduledCollector()];
try {
  await workers[0].saveSettings({ questions, platforms: ['yuanbao', 'qwen', 'doubao'], version: 0 });
  await Promise.all(workers.map(worker => worker.tick(() => morning)));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].questions, questions);
  assert.deepEqual(sent[0].platforms, ['yuanbao', 'doubao']);
  await workers[0].saveSettings({ questions: input.questions, platforms: ['doubao'], version: 1 });
} finally {
  await Promise.all(workers.map(worker => worker.db.end()));
}

const restarted = scheduledCollector();
try {
  await restarted.tick(() => morning + 60_000);
  assert.equal(sent.length, 1); // A restart and new settings cannot reopen the morning slot.
  const manual = { ...input, requestId: randomUUID() };
  await restarted.submit(manual);
  await restarted.tick(() => evening);
  assert.deepEqual(sent.slice(1), [manual]);
  await restarted.tick(() => evening + 30_000);
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2].questions, input.questions);
  assert.deepEqual(sent[2].platforms, ['doubao']);
  assert.notEqual(sent[0].requestId, sent[2].requestId);
  const { rows } = await restarted.db.query('SELECT * FROM geo.run WHERE owner=$1', [restarted.owner]);
  assert.equal(rows.length, 3);
  for (const task of sent) {
    const row = rows.find(item => item.request_id === task.requestId);
    assert.equal(row.status, 'completed');
    assert.ok(row.acknowledged_at);
    assert.equal((await results(restarted, row.id)).length, task.questions.length * task.platforms.length);
  }
  console.log('Daily detection: concurrent collectors, restart, saved settings, availability, busy retry and ACK OK');
} finally {
  await restarted.db.end();
}
