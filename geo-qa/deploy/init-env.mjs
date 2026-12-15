import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

// Exclusive creation prevents replacing a previous vault key, even on parallel runs.
const contents = ['API_TOKEN', 'WORKER_TOKEN', 'VAULT_SECRET']
  .map(name => `${name}=${randomBytes(32).toString('hex')}\n`).join('');

try {
  await writeFile(new URL('../.env', import.meta.url), contents, { flag: 'wx', mode: 0o600 });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
