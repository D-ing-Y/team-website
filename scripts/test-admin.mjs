// Keep the portable administrator verifier out of Git, images and command arguments.
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function makeVerifier(password) {
  if (password.trim().length < 7 || password.length > 128 || /[\r\n\0]/.test(password))
    throw Error('测试口令须为单行 7–128 位字符。');
  const salt = randomBytes(16);
  const digest = scryptSync(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
  return 'scrypt-v1:' + salt.toString('hex') + ':' + digest.toString('hex');
}

function apply(file, setting) {
  if (basename(file) !== '.env') throw Error('目标必须是服务目录下的 .env。');
  const stat = lstatSync(file, {throwIfNoEntry:false});
  if (stat && !stat.isFile()) throw Error('拒绝修改链接或非常规文件。');
  const old = stat ? readFileSync(file, 'utf8') : '';
  const key = /^[ \t]*(?:export[ \t]+)?ADMIN_LOGIN_VERIFIER[ \t]*=[^\r\n]*/gm;
  const count = old.match(key)?.length ?? 0;
  if (count > 1) throw Error('目标中有重复的 ADMIN_LOGIN_VERIFIER，请先检查。');
  const eol = old.includes('\r\n') ? '\r\n' : '\n';
  const next = count ? old.replace(key, setting) :
    old + (old && !old.endsWith('\n') ? eol : '') + setting + eol;
  if (next === old) return;
  const tmp = file + '.' + randomUUID();
  try {
    writeFileSync(tmp, next, { flag:'wx', mode:0o600 });
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

function main([action, source, ...targets]) {
  if (action === 'create' && source && !targets.length) {
    if (process.stdin.isTTY) throw Error('请通过受保护的标准输入传入口令。');
    const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
    writeFileSync(source, 'ADMIN_LOGIN_VERIFIER=' + makeVerifier(password) + '\n', { flag:'wx', mode:0o600 });
  } else if (action === 'apply' && source && targets.length) {
    const stat = lstatSync(source);
    if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077)))
      throw Error('请使用只有所有者可读的独立配置文件。');
    const setting = readFileSync(source, 'utf8').replace(/\r?\n$/, '');
    if (!/^ADMIN_LOGIN_VERIFIER=scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/.test(setting))
      throw Error('管理员配置格式无效。');
    for (const target of targets) apply(target, setting);
  } else {
    throw Error('用法为 node scripts/test-admin.mjs create <私有配置> 或 apply <私有配置> <服务/.env> ...');
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main(process.argv.slice(2));
