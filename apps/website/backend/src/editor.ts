import {
  BadRequestException, CanActivate, ConflictException, ExecutionContext, ForbiddenException,
  HttpException, Inject, Injectable, Logger, OnModuleDestroy, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { checkInvite, isCurrent, loginId, setPassword, subject, verify } from './accounts.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { Pool, type PoolClient } from 'pg';
import type { Admissions, Home, SiteDocument } from '../../shared/site.js';
import { initialPage, keys, withSampleDetails } from './guide.js';
import {
  decodeDocument, encode, initialHome, validatePage, validateHome,
  type Body, type Content, type Section,
} from './content.js';

type Member = { id: string; name: string };
type Revision = {
  id: string; version: number; title: string; body: Body; createdAt: Date;
  publishedAt: Date | null; author: string; live: number | null;
};
type Session = { username: string; fingerprint: string; expires: number };
export type EditorRequest = IncomingMessage & { member: Member; session: Session };

const duration = 8 * 60 * 60;

function peer(req: IncomingMessage) {
  const ip = req.headers['x-real-ip'];
  return typeof ip === 'string' && req.headers['x-forwarded-proto'] === 'https' ? ip : '';
}

function cookie(req: IncomingMessage) {
  return req.headers.cookie?.match(/(?:^|; *)site_editor=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '';
}

export function checkOrigin(req: IncomingMessage) {
  const { origin, host } = req.headers;
  const scheme = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const write = req.method !== 'GET' && req.method !== 'HEAD';
  if ((write && req.headers['x-site-editor'] !== '1') ||
      ((write || origin !== undefined) && (!host || origin !== `${scheme}://${host}`))) {
    throw new ForbiddenException('请从本站管理页操作。');
  }
}

// Both workbenches authorize the internal account id, even if its login name changes.
export function requireAdministrator(id: string | undefined) {
  if (id !== 'admin') throw new ForbiddenException('仅信息科管理员可使用工作台。');
}

function setSession(res: ServerResponse, token: string) {
  const secure = res.req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  // Clear the previous, narrower cookie so it cannot shadow this session on /api/admin.
  res.setHeader('Set-Cookie', [
    `site_editor=${token}; HttpOnly; Path=/api; SameSite=Strict; Max-Age=${token ? duration : 0}${secure}`,
    `site_editor=; HttpOnly; Path=/api/admin; SameSite=Strict; Max-Age=0${secure}`,
  ]);
}

@Injectable()
export class Editor implements OnModuleDestroy {
  private readonly sessions = new Map<string, Session>();
  private readonly db = new Pool({
    user: 'website_editor', password: process.env.EDITOR_DB_PASSWORD || '',
    max: 4, connectionTimeoutMillis: 3000, statement_timeout: 5000, idle_in_transaction_session_timeout: 10000,
  });

  constructor() {
    this.db.on('error', () => Logger.warn('编辑连接已断开'));
  }

  async onModuleDestroy() { await this.db.end(); }

  private configured() {
    if (!process.env.EDITOR_DB_PASSWORD) {
      throw new ServiceUnavailableException('此环境尚未启用管理端，请联系部署同学。');
    }
  }

  async transaction<T>(action: (db: PoolClient) => Promise<T>): Promise<T> {
    this.configured();
    let client: PoolClient | undefined;
    try {
      client = await this.db.connect();
      await client.query('BEGIN');
      const result = await action(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      if (error instanceof HttpException) throw error;
      const code = (error as { code?: string }).code;
      if (code === '23505') throw new ConflictException('页面已有新版本，请刷新后核对。');
      if (code === '23514') throw new BadRequestException('发布检查未通过，请核对管理员及图片授权。');
      Logger.warn('工作台请求失败 ' + (code ?? 'unknown'));
      throw new ServiceUnavailableException('工作台暂时不可用，请稍后再试。');
    } finally {
      client?.release();
    }
  }

  async active(db: PoolClient, name: string) {
    const { rows: [user] } = await db.query<Member>(
      "SELECT id, display_name AS name FROM core.member WHERE auth_subject=$1 AND active FOR SHARE", [subject(name)],
    );
    if (!user) throw new ForbiddenException('本站管理员已停用。');
    return user;
  }

  async login(req: IncomingMessage, res: ServerResponse, input: { username: unknown; password: unknown }) {
    checkOrigin(req);
    this.configured();
    const name = loginId(input?.username);
    const fingerprint = await verify(name, input?.password, peer(req));
    if (!fingerprint) throw new UnauthorizedException('账号或密码错误，或账号尚未启用。');
    requireAdministrator(name);
    await this.transaction(db => this.active(db, name));
    return this.start(req, res, name, fingerprint);
  }

  async activate(req: IncomingMessage, res: ServerResponse, input: { username: unknown; password: unknown; token: unknown }) {
    checkOrigin(req);
    const name = loginId(input?.username);
    requireAdministrator(name);
    if (!name || !checkInvite(name, input?.token)) throw new BadRequestException('邀请已过期或已使用，请联系管理员重新生成。');
    await this.transaction(db => this.active(db, name));
    const fingerprint = await setPassword(name, input.password, { token: input.token });
    return this.start(req, res, name, fingerprint);
  }

  async password(req: EditorRequest, res: ServerResponse, input: { current: unknown; password: unknown }) {
    const { username: name, fingerprint } = req.session;
    if (await verify(name, input?.current, peer(req)) !== fingerprint) throw new BadRequestException('当前密码错误。');
    if (input.current === input.password) throw new BadRequestException('请使用与原密码不同的新密码。');
    const next = await setPassword(name, input.password, { fingerprint, peer: peer(req) });
    return this.start(req, res, name, next);
  }

  private start(req: IncomingMessage, res: ServerResponse, name: string, fingerprint: string) {
    if (!isCurrent(name, fingerprint, peer(req))) throw new UnauthorizedException('凭据已变更，请重新登录。');
    this.sessions.delete(cookie(req));
    const now = Date.now();
    for (const [key, session] of this.sessions) if (session.expires <= now) this.sessions.delete(key);
    if (this.sessions.size >= 100) this.sessions.delete(this.sessions.keys().next().value!);
    const token = randomBytes(32).toString('hex');
    this.sessions.set(token, { username: name, fingerprint, expires: now + duration * 1000 });
    setSession(res, token);
    return { ok: true };
  }

  logout(req: IncomingMessage, res: ServerResponse) {
    checkOrigin(req);
    this.sessions.delete(cookie(req));
    setSession(res, '');
  }

  async authorize(context: ExecutionContext) {
    const http = context.switchToHttp();
    http.getResponse<ServerResponse>().setHeader('Cache-Control', 'private, no-store');
    const req = http.getRequest<EditorRequest>();
    checkOrigin(req);
    this.configured();
    const token = cookie(req);
    const session = this.sessions.get(token);
    if (!session || session.expires <= Date.now() || !isCurrent(session.username, session.fingerprint, peer(req))) {
      this.sessions.delete(token);
      throw new UnauthorizedException('请登录工作台。');
    }
    requireAdministrator(session.username);
    req.session = session;
    req.member = await this.transaction(db => this.active(db, session.username));
    return true;
  }

  async writer(db: PoolClient, req: EditorRequest) {
    const member = await this.active(db, req.session.username);
    if (this.sessions.get(cookie(req)) !== req.session || !isCurrent(req.session.username, req.session.fingerprint, peer(req))) {
      throw new UnauthorizedException('请重新登录。');
    }
    return member;
  }
}

@Injectable()
export class EditorGuard implements CanActivate {
  constructor(@Inject(Editor) private readonly editor: Editor) {}
  canActivate(context: ExecutionContext) {
    return this.editor.authorize(context);
  }
}

const pathFor = (key: Section) => key === 'home' ? '/' : '/' + key;

export async function document(db: PoolClient, key: Section): Promise<SiteDocument<Content>> {
  const { rows } = await db.query<Revision>(`
    SELECT r.version_no AS version, r.title, r.body, r.created_at AS "createdAt", m.display_name AS author,
           r.published_at AS "publishedAt", l.version_no AS live
    FROM web.page p JOIN content.revision r ON r.page_id=p.id
    LEFT JOIN content.revision l ON l.id=p.live_revision_id
    JOIN core.member m ON m.id=r.author_id
    WHERE p.path=$1 ORDER BY r.version_no DESC LIMIT 20`, [pathFor(key)]);
  const history = rows.map(({ version, title, body, createdAt, publishedAt, author }) => ({
    version, createdAt: createdAt.toISOString(), publishedAt: publishedAt?.toISOString() ?? null,
    author, value: decodeDocument(key, title, body),
  }));
  const latest = history[0]?.value;
  const value = key === 'home' ? latest ?? initialHome() :
    latest ? withSampleDetails(key, latest as Admissions) : initialPage(key);
  return { version: rows[0]?.version ?? 0, live: rows[0]?.live ?? null, value, history };
}

export type Change = { base: number; live: number | null; value: Home | Admissions; publish: boolean };

export async function save(db: PoolClient, member: Member, key: Section, input: Change) {
  if ((key !== 'home' && !keys.includes(key)) || typeof input?.publish !== 'boolean' ||
      !Number.isInteger(input.base) || (input.live !== null && !Number.isInteger(input.live))) {
    throw new BadRequestException('请核对编辑页面与版本。');
  }
  const value = key === 'home' ? validateHome(input.value as Home) :
    validatePage(key, input.value as Admissions, input.publish);
  const path = pathFor(key);
  await db.query('INSERT INTO web.page(path,page_type) VALUES($1,$2) ON CONFLICT(path) DO NOTHING',
    [path, key === 'home' ? 'home' : 'page']);
  const { rows: [page] } = await db.query<{id: string}>('SELECT id FROM web.page WHERE path=$1 FOR UPDATE', [path]);
  const current = await document(db, key);
  if (input.base !== current.version || input.live !== current.live) {
    throw new ConflictException('另一位编辑已更新此页，未覆盖对方的修改。请先保留你的文字，再重新读取。');
  }
  if (key === 'admissions' && (current.history[0]?.value as Admissions | undefined)?.guide &&
      !(value as Admissions).guide) {
    throw new ConflictException('简章已包含分组资料，请刷新工作台，保留分组或在新版编辑器中清空。');
  }
  const { title, body, ids } = encode(value);
  if (ids.length) {
    const checked = await db.query(`SELECT id FROM evidence.source s WHERE id=ANY($1::uuid[])
      AND object_key='site/' || id::text || '.webp' AND evidence.is_public_at(s, statement_timestamp())
      ORDER BY id FOR SHARE`, [ids]);
    if (checked.rowCount !== ids.length) throw new BadRequestException('图片授权不可用，请更换或移除该图片。');
  }
  let version = current.version;
  if (!version || !isDeepStrictEqual(current.value, value)) {
    version++;
    const { rows: [revision] } = await db.query<{id: string}>(`INSERT INTO content.revision
      (page_id, version_no, title, body, author_id) VALUES($1,$2,$3,$4,$5) RETURNING id`,
      [page!.id, version, title, body, member.id]);
    for (const id of ids) {
      await db.query('INSERT INTO content.revision_source(revision_id,source_id) VALUES($1,$2)', [revision!.id, id]);
    }
  }
  if (input.publish && version !== current.live) {
    await db.query(`SELECT content.publish_revision(id,$3) FROM content.revision
      WHERE page_id=$1 AND version_no=$2`, [page!.id, version, member.id]);
  }
  return document(db, key);
}
