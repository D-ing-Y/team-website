import {
  BadRequestException, CanActivate, ConflictException, ExecutionContext, ForbiddenException,
  HttpException, Inject, Injectable, Logger, OnModuleDestroy, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { Pool, type PoolClient } from 'pg';
import type { Admissions, Home, SiteDocument } from '../../shared/site.js';
import {
  decodeDocument, encode, initialHome, validateAdmissions, validateHome,
  type Body, type Content, type Section,
} from './content.js';

type Member = { id: string; name: string };
type Revision = {
  id: string; version: number; title: string; body: Body; createdAt: Date;
  publishedAt: Date | null; author: string; live: number | null;
};
export type EditorRequest = IncomingMessage & { member: Member };

const duration = 8 * 60 * 60;
const digest = (value: string) => createHash('sha256').update(value).digest();

function cookie(req: IncomingMessage) {
  return req.headers.cookie?.match(/(?:^|; *)site_editor=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '';
}

export function checkOrigin(req: IncomingMessage) {
  const { origin, host } = req.headers;
  if (!host || req.headers['x-site-editor'] !== '1' ||
      (origin !== `http://${host}` && origin !== `https://${host}`)) {
    throw new ForbiddenException('请从本站管理页操作。');
  }
}

function setSession(res: ServerResponse, token: string) {
  const secure = res.req.headers.origin?.startsWith('https:') ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    `site_editor=${token}; HttpOnly; Path=/api/admin; SameSite=Strict; Max-Age=${token ? duration : 0}${secure}`);
}

@Injectable()
export class Editor implements OnModuleDestroy {
  private readonly sessions = new Map<string, number>();
  private readonly secret = process.env.ADMIN_KEY;
  private readonly db = new Pool({
    user: 'website_editor', password: process.env.EDITOR_DB_PASSWORD || '',
    max: 4, connectionTimeoutMillis: 3000, statement_timeout: 5000, idle_in_transaction_session_timeout: 10000,
  });

  constructor() {
    this.db.on('error', () => Logger.warn('编辑连接已断开'));
  }

  async onModuleDestroy() { await this.db.end(); }

  private configured() {
    const key = this.secret;
    if (!key || key.length < 24 || !process.env.EDITOR_DB_PASSWORD ||
        key === process.env.EDITOR_DB_PASSWORD || key === process.env.PGPASSWORD) {
      throw new ServiceUnavailableException('此环境尚未启用管理端，请联系部署同学配置独立口令。');
    }
    return key;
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

  async active(db: PoolClient) {
    const { rows: [user] } = await db.query<Member>(
      "SELECT id, display_name AS name FROM core.member WHERE auth_subject='site:editor' AND active FOR SHARE",
    );
    if (!user) throw new ForbiddenException('本站管理员已停用。');
    return user;
  }

  async login(req: IncomingMessage, res: ServerResponse, password: unknown) {
    checkOrigin(req);
    const expected = this.configured();
    if (typeof password !== 'string' || !timingSafeEqual(digest(password), digest(expected))) {
      throw new UnauthorizedException('管理口令不正确，请重新输入。');
    }
    await this.transaction(db => this.active(db));
    this.sessions.delete(cookie(req));
    const now = Date.now();
    for (const [key, expires] of this.sessions) if (expires <= now) this.sessions.delete(key);
    if (this.sessions.size >= 100) this.sessions.delete(this.sessions.keys().next().value!);
    const token = randomBytes(32).toString('hex');
    this.sessions.set(token, now + duration * 1000);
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
    if (req.method !== 'GET' && req.method !== 'HEAD') checkOrigin(req);
    this.configured();
    const token = cookie(req);
    if ((this.sessions.get(token) ?? 0) <= Date.now()) {
      this.sessions.delete(token);
      throw new UnauthorizedException('请登录工作台。');
    }
    req.member = await this.transaction(db => this.active(db));
    return true;
  }
}

@Injectable()
export class EditorGuard implements CanActivate {
  constructor(@Inject(Editor) private readonly editor: Editor) {}
  canActivate(context: ExecutionContext) {
    return this.editor.authorize(context);
  }
}

const pathFor = (key: Section) => key === 'home' ? '/' : '/admissions';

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
  const value = history[0]?.value ?? (key === 'home' ? initialHome() : { title: '招生简章', paragraphs: [] });
  return { version: rows[0]?.version ?? 0, live: rows[0]?.live ?? null, value, history };
}

export type Change = { base: number; live: number | null; value: Home | Admissions; publish: boolean };

export async function save(db: PoolClient, member: Member, key: Section, input: Change) {
  if ((key !== 'home' && key !== 'admissions') || typeof input?.publish !== 'boolean' ||
      !Number.isInteger(input.base) || (input.live !== null && !Number.isInteger(input.live))) {
    throw new BadRequestException('请核对编辑页面与版本。');
  }
  const value = key === 'home' ? validateHome(input.value as Home) :
    validateAdmissions(input.value as Admissions, input.publish);
  const path = pathFor(key);
  await db.query('INSERT INTO web.page(path,page_type) VALUES($1,$2) ON CONFLICT(path) DO NOTHING',
    [path, key === 'home' ? 'home' : 'page']);
  const { rows: [page] } = await db.query<{id: string}>('SELECT id FROM web.page WHERE path=$1 FOR UPDATE', [path]);
  const current = await document(db, key);
  if (input.base !== current.version || input.live !== current.live) {
    throw new ConflictException('另一位编辑已更新此页，未覆盖对方的修改。请先保留你的文字，再重新读取。');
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
