// Run inside the API container. No browser session, login or paid question is created.
import { access, constants } from 'node:fs/promises';

try {
  await access(process.env.VAULT_DIR, constants.R_OK | constants.W_OK | constants.X_OK);
  console.log('密钥目录可访问');
} catch {
  console.error('密钥目录不可访问');
  process.exitCode = 1;
}

for (const [name, base, path] of [
  ['api', process.env.GEO_MANAGED ? "http://127.0.0.1:3000" : process.env.SITE_ORIGIN, '/health'],
  ['网站', process.env.GEO_MANAGED ? "http://127.0.0.1:3000" : process.env.SITE_ORIGIN, '/'],
  ['doubao', process.env.DOUBAO_WORKER_URL, '/health'],
  ['qwen', process.env.QWEN_WORKER_URL, '/health'],
  ['yuanbao', process.env.YUANBAO_WORKER_URL, '/health'],
]) {
  try {
    const res = await fetch(new URL(path, base), {
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    await res.body?.cancel();
    if (!res.ok || (path === '/' && !res.headers.get('content-type')?.includes('text/html'))) {
      throw new Error();
    }
    console.log(name, '可访问');
  } catch {
    console.error(name, '不可访问');
    process.exitCode = 1;
  }
}
