import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { askOfficial } from '../backend/official/index.js';
import { Vault, defaultModel } from '../backend/vault.js';

const alice = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const first = { key: 'first-secret-key', model: 'first-model' };
const second = { key: 'second-secret-key', model: 'second-model' };

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'geo-qa-vault-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const dir = join(root, 'credentials');
  const secret = randomBytes(32).toString('hex');
  return { dir, secret, vault: new Vault(dir, secret) };
}

test('Vault keeps keys private across profiles, reloads and deletes', async t => {
  const { dir, vault, secret } = await fixture(t);
  await Promise.all([
    vault.set(alice, 'deepseek', first),
    vault.set(bob, 'deepseek', second),
  ]);
  const reopened = new Vault(dir, secret);
  assert.deepEqual(await reopened.get(alice, 'deepseek'), first);
  assert.deepEqual(await reopened.get(bob, 'deepseek'), second);
  assert.deepEqual(await reopened.summary(alice), {
    deepseek: { configured: true, model: first.model },
  });
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  const names = await readdir(dir);
  assert.equal(names.length, 2);
  for (const name of names) {
    const file = join(dir, name);
    const data = await readFile(file);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    for (const value of [first.key, second.key, first.model, second.model, secret]) {
      assert.equal(name.includes(value) || data.includes(value), false);
    }
  }
  assert.equal(JSON.stringify(vault).includes(secret), false);
  await vault.set(alice, 'deepseek', null);
  await vault.set(alice, 'deepseek', null);
  assert.deepEqual((await reopened.summary(alice)).deepseek, {
    configured: false, model: defaultModel('deepseek'),
  });
  assert.deepEqual(await reopened.get(bob, 'deepseek'), second);
});

test('Vault authenticates data and profile, with a fresh nonce per save', async t => {
  const { dir, vault } = await fixture(t);
  await vault.set(alice, 'deepseek', first);
  const file = join(dir, (await readdir(dir))[0]);
  const original = await readFile(file);
  await vault.set(alice, 'deepseek', first);
  assert.notDeepEqual(original, await readFile(file));
  const rejected = { message: 'vault_read_failed' };
  await assert.rejects(new Vault(dir, 'wrong-secret').get(alice, 'deepseek'), rejected);
  await vault.set(bob, 'deepseek', second);
  const other = join(dir, (await readdir(dir)).find(n => n.startsWith(bob))!);
  await writeFile(other, original);
  await assert.rejects(vault.get(bob, 'deepseek'), rejected);
  original[original.length - 1] ^= 1;
  await writeFile(file, original);
  await assert.rejects(vault.get(alice, 'deepseek'), rejected);
  await writeFile(file, original.subarray(0, 16));
  await assert.rejects(vault.get(alice, 'deepseek'), rejected);
});

test('Vault rejects unsafe paths, keys and models before replacing a valid credential', async t => {
  const { dir, vault } = await fixture(t);
  assert.throws(() => new Vault(dir, ''), { message: 'invalid_vault_config' });
  for (const value of [alice.toUpperCase(), alice.slice(1), '../' + alice, alice + '\n']) {
    await assert.rejects(vault.set(value, 'deepseek', first), { message: 'invalid_vault_slot' });
  }
  await assert.rejects(vault.get(alice, '../' as 'deepseek'), { message: 'invalid_vault_slot' });
  await vault.set(alice, 'deepseek', first);
  for (const credential of [
    { ...second, key: 'secret\r\nx-test: value' },
    { ...second, key: '' },
    { ...second, model: '../outside' },
    { ...second, model: second.key },
  ]) {
    await assert.rejects(vault.set(alice, 'deepseek', credential), { message: 'invalid_credential' });
  }
  assert.deepEqual(await vault.get(alice, 'deepseek'), first);
});

test('Retired Doubao credentials are never read, overwritten or deleted', async t => {
  const { vault, dir } = await fixture(t);
  await vault.set(alice, 'deepseek', first);
  const old = join(dir, alice + '.doubao.enc');
  const sentinel = randomBytes(64);
  await writeFile(old, sentinel);
  assert.deepEqual(await vault.summary(alice), {
    deepseek: { configured: true, model: first.model },
  });
  // Reject old JavaScript callers before any filesystem access.
  // @ts-expect-error The web platform cannot use a vault slot.
  await assert.rejects(vault.get(alice, 'doubao'), { message: 'invalid_vault_slot' });
  // @ts-expect-error The web platform cannot replace an old slot.
  await assert.rejects(vault.set(alice, 'doubao', second), { message: 'invalid_vault_slot' });
  // @ts-expect-error The web platform cannot delete an old slot.
  await assert.rejects(vault.set(alice, 'doubao', null), { message: 'invalid_vault_slot' });
  await vault.set(alice, 'deepseek', null);
  assert.deepEqual(await readFile(old), sentinel);
});

test('DeepSeek isolates concurrent overrides and never borrows server keys for UI requests', async t => {
  const env = { DEEPSEEK_API_KEY: 'server-deepseek', DEEPSEEK_MODEL: 'server-deepseek-model' };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
    process.env[name] = value;
  }
  const signal = new AbortController().signal;
  const seen: Request[] = [];
  const fetchMock: typeof fetch = async (input, init) => {
    seen.push(new Request(input, init));
    await new Promise<void>(resolve => setImmediate(resolve));
    return new Response('redacted', { status: 429 });
  };
  const missing = await askOfficial('deepseek', 'q', signal, fetchMock, null);
  assert.equal(missing.error, 'missing_api_key');
  const invalid = await askOfficial('deepseek', 'q', signal, fetchMock, { key: first.key, model: '' });
  assert.equal(invalid.error, 'invalid_credential');
  assert.equal(seen.length, 0);
  const legacy = { key: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL };
  const expected = [first, second, legacy];
  const calls = [first, second, undefined].map(credential =>
    askOfficial('deepseek', 'q', signal, fetchMock, credential));
  for (const [name, value] of Object.entries(env)) assert.equal(process.env[name], value);
  const results = await Promise.all(calls);
  assert.equal(seen.length, expected.length);
  for (const [i, request] of seen.entries()) {
    const { key, model } = expected[i];
    assert.equal(request.headers.get('x-api-key'), key);
    assert.equal((await request.json()).model, model);
    assert.equal(JSON.stringify(results).includes(key), false);
  }
});
