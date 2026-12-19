import { BadRequestException, ConflictException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isIP } from 'node:net';
import type { Account } from '../../shared/site.js';

type Credential = { login?: string; appliedVerifier?: string } & (
  | { state: 'pending'; digest: string; expires: number }
  | { state: 'active'; salt: string; digest: string }
  | { state: 'temporary'; salt: string; digest: string; expires: number; network: string }
  | { state: 'disabled' }
);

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

// An explicit deployment setting initializes or rotates the owner once. A later
// password change or recovery must survive a restart with the same setting.
export function configureAdministrator(value = process.env.ADMIN_LOGIN_VERIFIER) {
  if (!value) return;
  const match = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(value);
  if (!match) throw Error('ADMIN_LOGIN_VERIFIER 格式无效');
  const current = read('admin');
  const appliedVerifier = sha(value);
  if (current?.state === 'disabled' || current?.appliedVerifier === appliedVerifier) return;
  replace('admin', { state: 'active', login: 'admin', salt: match[1]!, digest: match[2]!, appliedVerifier });
}

// admin 是原有主管理员的内部标识。修改登录名不会把编辑者提升为主管理员。
export function loginName(id: string) {
  return id === 'admin' ? read(id)?.login ?? id : id;
}

export function loginId(input: unknown) {
  const value = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (value === loginName('admin').toLowerCase()) return 'admin';
  return value === 'admin' || !names.test(value) ? '' : value;
}

export function temporaryUntil(id: string) {
  const c = read(id);
  return c?.state === 'temporary' ? new Date(c.expires).toISOString() : null;
}

export function accountList(): Account[] {
  return readdirSync(root).filter(n => n.endsWith('.json')).sort().map(n => {
    const username = n.slice(0, -5);
    const stored = read(username)!;
    const state = 'expires' in stored && stored.expires <= Date.now() ? 'expired' :
      stored.state === 'temporary' ? 'active' : stored.state;
    return { username: loginName(username), state };
  });
}

export function invite(name: string, reset: boolean) {
  const existing = read(name);
  if (existing && !reset) throw new ConflictException('账号已存在，请使用重置邀请。');
  if (!existing && reset) throw new ConflictException('未找到该账号。');
  const token = randomBytes(32).toString('base64url');
  replace(name, { state: 'pending', login: existing?.login, appliedVerifier: existing?.appliedVerifier,
    digest: sha(token), expires: Date.now() + 48 * 3600_000 });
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

export function isCurrent(name: string, fingerprint: string, peer: string) {
  const c = read(name);
  if (!c || (c.state !== 'active' && c.state !== 'temporary') || sha(c.digest) !== fingerprint) return false;
  return c.state === 'active' || (c.expires > Date.now() && isIP(peer) !== 0 && sha(c.salt + ':' + peer) === c.network);
}

export async function verify(name: string, password: unknown, peer: string): Promise<string | null> {
  if (typeof password !== 'string' || !password || password.length > 128) return null;
  const c = names.test(name) ? read(name) : null;
  const ready = c?.state === 'active' || c?.state === 'temporary';
  const hash = await derive(password, ready ? c.salt : '00'.repeat(16));
  if (!ready || !timingSafeEqual(hash, Buffer.from(c.digest, 'hex'))) return null;
  const fingerprint = sha(c.digest);
  return isCurrent(name, fingerprint, peer) ? fingerprint : null;
}

export function checkInvite(name: string, token: unknown) {
  const c = read(name);
  return c?.state === 'pending' && c.expires > Date.now() && typeof token === 'string' &&
    token.length === 43 && timingSafeEqual(Buffer.from(sha(token)), Buffer.from(c.digest));
}

// 仅供后端容器内的首次交接。没有 HTTP 入口，不能覆盖已启用的账号。
export async function provisionOwner(login: string, password: string, peer: string, token: string) {
  const key = username(login);
  function check() {
    if (!checkInvite('admin', token) || (key !== 'admin' && read(key))) throw invalid();
  }
  check();
  if (!isIP(peer) || password.length < 6 || password.length > 128) throw new BadRequestException('请核对交接信息。');
  const salt = randomBytes(16).toString('hex');
  const digest = (await derive(password, salt)).toString('hex');
  check();
  const expires = Date.now() + 24 * 3600_000;
  replace('admin', { state: 'temporary', login: login.trim(), salt, digest, expires,
    network: sha(salt + ':' + peer), appliedVerifier: read('admin')?.appliedVerifier });
  return new Date(expires).toISOString();
}

export async function setPassword(name: string, password: unknown, proof: { token: unknown } | { fingerprint: string; peer: string }) {
  function check() {
    if ('token' in proof ? !checkInvite(name, proof.token) : !isCurrent(name, proof.fingerprint, proof.peer)) throw invalid();
  }
  check();
  const login = loginName(name);
  if (typeof password !== 'string' || password.trim().length < 12 || password.length > 128 ||
      password.toLowerCase().includes(login.toLowerCase()) || new Set(password).size < 4) {
    throw new BadRequestException('请设置 12–128 位密码，避免包含账号或只有重复字符。');
  }
  const salt = randomBytes(16).toString('hex');
  const digest = (await derive(password, salt)).toString('hex');
  check();
  replace(name, { state: 'active', login, salt, digest, appliedVerifier: read(name)?.appliedVerifier });
  return sha(digest);
}
