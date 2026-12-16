// Run only in a disposable migrated test database, never against a shared instance.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Sync } from '../dist/geo/sync.js';
import { MissingRun } from '../dist/geo/provider.js';

assert.match(process.env.PGDATABASE ?? '', /^geo_test_[a-z0-9_]+$/);
const fixture = async name => JSON.parse(await readFile(
  new URL('../../geo-qa/examples/' + name + '.json', import.meta.url), 'utf8'));
const [input, accepted, paused, completed] = await Promise.all(
  ['request', 'accepted', 'paused', 'completed'].map(fixture));
Object.assign(process.env, { SITE_NAME: '云帆科技馆', GEO_API_BASE_URL: 'http://old.invalid' });
const owner = 'test/' + randomUUID();
const initial = new Sync();
let submits = 0;
initial.current.request = async (_, path, method) => {
  if (method === 'POST') { submits++; return accepted; }
  return paused;
};
const request = { ...input, requestId: randomUUID() };
const [one, two] = await Promise.all([initial.submit(owner,request),initial.submit(owner,request)]);
assert.equal(one.id, two.id);
assert.equal(submits, 1);
await initial.tick();
const batch = (await initial.db.query('SELECT * FROM geo.run WHERE id=$1',[one.id])).rows[0];
assert.equal(batch.finished, 3);
assert.deepEqual(batch.paused, ['yuanbao']);
await initial.db.end();

// Restart on a different endpoint. Polls must remain on the original instance.
process.env.GEO_PREVIOUS_API_BASE_URL = process.env.GEO_API_BASE_URL;
process.env.GEO_API_BASE_URL = 'http://new.invalid';
const sync = new Sync();
try {
  sync.current.request = async () => { throw new Error('wrong instance'); };
  sync.previous.request = async () => completed;
  await sync.tick();
  await sync.save(batch, completed);
  await sync.save(batch, paused);
  const data = await sync.db.query('SELECT * FROM geo.result WHERE run_id=$1',[one.id]);
  assert.equal(data.rowCount, 4);
  assert.equal(data.rows.find(x=>x.platform==='yuanbao').payload.answer_status, 'completed');
  assert.equal(data.rows.find(x=>x.platform==='qwen').payload.search_status,'unverified');
  const read = async id => (await sync.db.query('SELECT status, finished FROM geo.run WHERE id=$1',[id])).rows[0];
  assert.deepEqual(await read(one.id),{ status:'completed',finished:4 });
  const next = () => sync.submit(owner,{ ...input,requestId:randomUUID() });
  let calls = 0;
  sync.current.request = async () => { calls++; throw new Error('lost response'); };
  const unknown = await next();
  await sync.tick();
  assert.equal((await read(unknown.id)).status,'uncertain');
  assert.equal(calls,1);
  sync.current.request = async () => ({...accepted,run_id:randomUUID()});
  const lost = await next();
  sync.current.request = async () => { throw new MissingRun(); };
  await sync.tick();
  assert.equal((await read(lost.id)).status,'interrupted');
  console.log('Replay, idempotency, restart, switching, missing and uncertain OK');
} finally { await sync.db.end(); }
