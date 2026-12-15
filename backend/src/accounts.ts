import { BadRequestException, ConflictException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Account } from '../../shared/site.js';

type Credential =
  | { state: 'pending'; digest: string; expires: number }
  | { state: 'active'; salt: string; digest: string }
  | { state: 'disabled' };

const root = resolve('accounts');
const names = /^[a-z][a-z0-9_-]{2,31}$/;
const invalid = () => new BadRequestException('邀请已过期或已使用，请联系管理员重新生成。');
const busy = () => new ServiceUnavailableException('暂时无法读写账号，请联系部署同学。');
const sha = (input: string) => createHash('sha256').update(input).digest('hex');

export function username(input: unknown) {
  const value = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (!names.test(value)) throw new BadRequestException('账号以字母开头，限 3–32 位英文字母、数字、下划线或短横线。');
  return value;
}

export const subject = (name: string) => name === 'admin' ? 'site:editor' : 'site:login:' + username(name);

function file(name: string) {
  return resolve(root, username(name) + '.json');
}

function read(name: string): Credential | null {
  try {
    return JSON.parse(readFileSync(file(name), 'utf8')) as Credential;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw busy();
  }
}

// 一个账号一个私有文件。单实例中校验旧值与原子替换之间没有异步等待。
function replace(name: string, value: Credential) {
  const target = file(name);
  const temp = target + '.' + randomBytes(8).toString('hex');
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    writeFileSync(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    renameSync(temp, target);
  } catch { throw busy(); }
}

export function accountList(): Account[] {
  return readdirSync(root).filter(n => n.endsWith('.json')).sort().map(n => {
    const username = n.slice(0, -5);
    const stored = read(username)!;
    return { username, state: stored.state === 'pending' && stored.expires <= Date.now() ? 'expired' : stored.state };
  });
}

export function invite(name: string, reset: boolean) {
  const existing = read(name);
  if (existing && !reset) throw new ConflictException('账号已存在，请使用重置邀请。');
  if (!existing && reset) throw new ConflictException('未找到该账号。');
  const token = randomBytes(32).toString('base64url');
  replace(name, { state: 'pending', digest: sha(token), expires: Date.now() + 48 * 3600_000 });
  return { token };
}

export function disable(name: string) {
  if (!read(name)) throw new BadRequestException('未找到该账号。');
  replace(name, { state: 'disabled' });
  return {};
}

let inflight = 0;
async function derive(password: string, salt: string) {
  if (inflight >= 4) throw new HttpException('登录繁忙，请稍后重试。', 429);
  inflight++;
  try {
    return await new Promise<Buffer>((resolve, reject) =>
      scrypt(password, Buffer.from(salt, 'hex'), 64,
        { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
        (error, key) => error ? reject(error) : resolve(key)));
  } finally { inflight--; }
}

export function isCurrent(name: string, fingerprint: string) {
  const c = read(name);
  return c?.state === 'active' && sha(c.digest) === fingerprint;
}

export async function verify(name: string, password: unknown): Promise<string | null> {
  if (typeof password !== 'string' || !password || password.length > 128) return null;
  const c = names.test(name) ? read(name) : null;
  const hash = await derive(password, c?.state === 'active' ? c.salt : '00'.repeat(16));
  if (c?.state !== 'active' || !timingSafeEqual(hash, Buffer.from(c.digest, 'hex'))) return null;
  const fingerprint = sha(c.digest);
  return isCurrent(name, fingerprint) ? fingerprint : null;
}

export function checkInvite(name: string, token: unknown) {
  const c = read(name);
  return c?.state === 'pending' && c.expires > Date.now() && typeof token === 'string' &&
    token.length === 43 && timingSafeEqual(Buffer.from(sha(token)), Buffer.from(c.digest));
}

export async function setPassword(name: string, password: unknown, proof: { token: unknown } | { fingerprint: string }) {
  function check() {
    if ('token' in proof ? !checkInvite(name, proof.token) : !isCurrent(name, proof.fingerprint)) throw invalid();
  }
  check();
  if (typeof password !== 'string' || password.trim().length < 12 || password.length > 128 ||
      password.toLowerCase().includes(name) || new Set(password).size < 4) {
    throw new BadRequestException('请设置 12–128 位密码，避免包含账号或只有重复字符。');
  }
  const salt = randomBytes(16).toString('hex');
  const digest = (await derive(password, salt)).toString('hex');
  check();
  replace(name, { state: 'active', salt, digest });
  return sha(digest);
}
