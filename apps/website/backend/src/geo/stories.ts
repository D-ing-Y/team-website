import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import type { PublicStory, Story, StoryRecord } from '../../../shared/site.js';
import { decodeDocument, field, uuid, type Body } from '../content.js';

const categories = ['review', 'notice', 'insight'];
const invalid = () => new BadRequestException('请检查文章分类、段落和图片设置。');
const conflict = () => new ConflictException('稿件已变化，请先复制本地修改，再从稿件箱重新打开。');
const storyPath = (id: string) => '/activities/' + id;
const pathPattern = '^/activities/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
export const paragraphs = (body: string) => body.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
export function pageIndex(input: unknown) {
  if (input === undefined) return 0;
  if (typeof input !== 'string' || !/^[1-9]\d{0,4}$/.test(input)) throw new BadRequestException('页码无效。');
  return Number(input) - 1;
}

export function checkStory(input: Story): Story {
  if (!categories.includes(input?.category) || !Array.isArray(input.photos) || input.photos.length > 6) throw invalid();
  const body = field(input.body, '文章正文', 12000).replace(/\r\n?/g, '\n');
  const blocks = paragraphs(body);
  if (blocks.length > 300) throw new BadRequestException('请将正文整理至 300 段以内。');
  const seen = new Set<string>();
  const photos = input.photos.map(p => {
    if (typeof p?.id !== 'string' || !uuid.test(p.id) || seen.has(p.id) || !Number.isInteger(p.after)
        || p.after < 1 || p.after > blocks.length) throw invalid();
    seen.add(p.id);
    return { id: p.id, after: p.after, caption: field(p.caption, '图注', 120, true), alt: field(p.alt, '图片说明', 120) };
  });
  return { category: input.category, title: field(input.title, '标题', 100),
    summary: field(input.summary, '摘要', 320), body: blocks.join('\n\n'), photos };
}

// 图片仍由 001 的顶层 source_id 触发器校验。不保存策划案、提示词或模型核对意见。
function encode(value: Story): Body {
  return { blocks: [
    { type: 'activity', category: value.category, summary: value.summary },
    ...paragraphs(value.body).map(text => ({ type: 'paragraph', text })),
    ...value.photos.map(({ id, ...rest }) => ({ type: 'image', source_id: id, ...rest })),
  ] };
}

type Row = { path: string; title: string; body: Body; revision: string; version: number; live: number | null; stamp: Date };
// 展示站可以公开演示资料。演示首页、缺少首页或无法识别的版本只沿用部署方配置。
export function schoolForWriting(page: Pick<Row, 'title' | 'body'> | undefined, configured: string | undefined) {
  if (page) {
    try {
      const home = decodeDocument('home', page.title, page.body);
      if ('badge' in home && !/演示|示例|demo/i.test(home.badge)) return home.name;
    } catch { /* 未识别的版本不用于生成稿件。 */ }
  }
  return configured?.trim() || '本园';
}

function decode(row: Row) {
  try {
    const b = row.body.blocks;
    const value = checkStory({ title: row.title, category: b[0]?.category as Story['category'], summary: b[0]?.summary as string,
      body: b.filter(x => x.type === 'paragraph').map(x => x.text).join('\n\n'),
      photos: b.filter(x => x.type === 'image').map(p => ({ id: p.source_id, after: p.after,
        caption: p.caption, alt: p.alt })) as Story['photos'] });
    if (value.title === row.title && isDeepStrictEqual(encode(value), row.body)) return value;
  } catch { /* 旧客户端不得抹去新字段。 */ }
  throw new ConflictException('当前版本暂时无法编辑这篇稿件，已保留原稿。');
}

const latest = `SELECT p.path,r.title,r.body,r.id AS revision,r.version_no AS version,
    l.version_no AS live,r.created_at AS stamp
    FROM web.page p
    JOIN LATERAL (SELECT id,version_no,title,body,created_at FROM content.revision
      WHERE page_id=p.id ORDER BY version_no DESC LIMIT 1) r ON true
    LEFT JOIN content.revision l ON l.id=p.live_revision_id
    WHERE p.page_type='article'`;

function record(row: Row): StoryRecord {
  return { id: row.path.slice(12), version: row.version, live: row.live, updated: row.stamp.toISOString(), value: decode(row) };
}

export async function manuscripts(db: PoolClient, index: number) {
  const { rows } = await db.query<Row>(latest + ' AND p.path ~ $1 ORDER BY stamp DESC, p.path LIMIT 21 OFFSET $2',
    [pathPattern, index * 20]);
  const articles: StoryRecord[] = [];
  for (const row of rows.slice(0,20)) {
    try { articles.push(record(row)); } catch { /* 未识别的稿件保留原状，不影响其他稿件。 */ }
  }
  return { articles, more: rows.length > 20 };
}

export async function authorized(db: PoolClient, ids: string[]) {
  if (!ids.length) return;
  const found = await db.query(`SELECT id FROM evidence.source s WHERE id=ANY($1::uuid[])
    AND object_key='site/' || id::text || '.webp' AND evidence.is_public_at(s, statement_timestamp())
    ORDER BY id FOR SHARE`, [ids]);
  if (found.rowCount !== ids.length) throw new BadRequestException('图片未授权、已过期或已撤回，请移除或更换后重试。');
}

type Change = { base: number; live: number | null; action: 'save' | 'publish' | 'withdraw'; value: Story; reviewed?: boolean };
export async function changeStory(db: PoolClient, author: string, id: string, input: Change) {
  if (!uuid.test(id) || !['save','publish','withdraw'].includes(input?.action) || !Number.isSafeInteger(input.base)
    || (input.live !== null && !Number.isSafeInteger(input.live))) throw invalid();
  const { action, base, live } = input;
  if (action === 'publish' && input.reviewed !== true) throw new BadRequestException('请先确认已完成人工审核。');
  const path = storyPath(id);
  if (!base && action !== 'withdraw') {
    await db.query("INSERT INTO web.page(path,page_type) VALUES($1,'article') ON CONFLICT(path) DO NOTHING", [path]);
  }
  const { rows: [p] } = await db.query<{id:string}>(
    "SELECT id FROM web.page WHERE path=$1 AND page_type='article' FOR UPDATE", [path]);
  if (!p) throw conflict();
  const read = async () => (await db.query<Row>(latest + ' AND p.path=$1', [path])).rows[0];
  const old = await read();
  if (base !== (old?.version ?? 0) || live !== (old?.live ?? null)) throw conflict();
  if (action === 'withdraw') {
    if (!live) throw conflict();
    await db.query('UPDATE web.page SET live_revision_id=NULL WHERE id=$1', [p.id]);
  } else {
    const value = checkStory(input.value);
    const ids = value.photos.map(photo => photo.id);
    await authorized(db, ids);
    let revision = old?.revision;
    if (!old || !isDeepStrictEqual(decode(old), value)) {
      const inserted = await db.query<{id:string}>(`INSERT INTO content.revision
        (page_id,version_no,title,body,author_id) VALUES($1,$2,$3,$4,$5) RETURNING id`,
        [p.id, base + 1, value.title, encode(value), author]);
      revision = inserted.rows[0]!.id;
      for (const image of ids) {
        await db.query('INSERT INTO content.revision_source(revision_id,source_id) VALUES($1,$2)', [revision, image]);
      }
    }
    if (action === 'publish') await db.query('SELECT content.publish_revision($1,$2)', [revision,author]);
  }
  return record((await read())!);
}

export async function publicStories(db: Pool, index: number, category?: unknown, id?: string) {
  if (id !== undefined && !uuid.test(id)) throw new NotFoundException();
  if (category !== undefined && (typeof category !== 'string' || !categories.includes(category))) throw invalid();
  const { rows } = await db.query<Row & { images: string[] }>(`SELECT p.path,p.title,p.body,p.published_at AS stamp,
    ARRAY(SELECT m.source_id FROM web.servable_media m WHERE m.revision_id=p.revision_id
      AND m.object_key='site/' || m.source_id::text || '.webp') images
    FROM web.servable_page p WHERE p.page_type='article' AND p.path ~ $1
      AND p.body->'blocks'->0->>'type'='activity'
      AND ($2::text IS NULL OR p.path=$2)
      AND ($3::text IS NULL OR p.body->'blocks'->0->>'category'=$3)
    ORDER BY p.published_at DESC,p.path LIMIT 13 OFFSET $4`,
    [pathPattern, id ? storyPath(id) : null, category ?? null, index * 12]);
  const articles: PublicStory[] = [];
  for (const row of rows.slice(0,12)) {
    try {
      const value = decode(row);
      articles.push({ ...value, photos: value.photos.filter(photo => row.images.includes(photo.id)),
        id: row.path.slice(12), published: row.stamp.toISOString() });
    } catch { /* 未支持的版本不公开。 */ }
  }
  if (id && !articles.length) throw new NotFoundException('文章未发布或已下架。');
  return { articles, more: rows.length > 12 };
}
