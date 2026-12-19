import { BadRequestException, NotFoundException, ServiceUnavailableException, StreamableFile } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import sharp from 'sharp';
import type { Asset } from '../../shared/site.js';
import { field, uuid } from './content.js';
import { keys } from './guide.js';
import type { Editor, EditorRequest } from './editor.js';

const filePath = (id: string) => resolve('media', id + '.webp');
const columns = `id, title, valid_until AS "validUntil", withdrawn_at AS "withdrawnAt",
  evidence.is_public_at(s, statement_timestamp()) AS usable`;

export async function images(db: PoolClient) {
  const { rows } = await db.query<Asset>(`SELECT ${columns} FROM evidence.source s
    WHERE object_key='site/' || id::text || '.webp' ORDER BY valid_from DESC, id`);
  return rows;
}

export async function image(db: Pool | PoolClient, id: string, draft = false) {
  if (!uuid.test(id)) throw new NotFoundException();
  const allowed = draft ? `SELECT id FROM evidence.source s WHERE id=$1 AND object_key=$2
    AND evidence.is_public_at(s, statement_timestamp())` :
    `SELECT m.source_id FROM web.servable_media m JOIN web.servable_page p USING (page_id, revision_id)
      WHERE (p.path=ANY($3::text[]) OR (p.page_type='article'
        AND p.path ~ '^/activities/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        AND p.body->'blocks'->0->>'type'='activity'))
      AND NOT (p.body->'blocks' @> '[{"type":"guide","visible":false}]'::jsonb)
      AND m.source_id=$1 AND m.object_key=$2`;
  const args = [id, `site/${id}.webp`];
  const found = await db.query(allowed, draft ? args : [...args, ['/', ...keys.map(k => '/' + k)]]).catch(() => {
    throw new ServiceUnavailableException('暂时无法读取图片。');
  });
  if (!found.rowCount) throw new NotFoundException();
  const data = await readFile(filePath(id)).catch(() => { throw new NotFoundException(); });
  return new StreamableFile(data, { type: 'image/webp', length: data.length });
}

export async function upload(editor: Editor, req: EditorRequest, input: Buffer | undefined, fields: Record<string, string>) {
  const title = field(fields?.title, '图片名称', 80);
  const ref = field(fields?.permission, '公开授权依据', 160);
  let until: Date | null = null;
  if (fields.until) {
    const end = new Date(fields.until + 'T00:00:00.000Z');
    until = new Date(end.getTime() + 16 * 3600_000); // 北京时间下一日零点
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.until) || !Number.isFinite(+end) ||
        end.toISOString().slice(0, 10) !== fields.until || +until <= Date.now()) {
      throw new BadRequestException('请选择有效的授权截止日期。');
    }
  }
  if (!input?.length) throw new BadRequestException('请选择图片文件。');
  let output: Buffer;
  try {
    const source = sharp(input, { limitInputPixels: 32_000_000, failOn: 'warning' });
    const { format, pages } = await source.metadata();
    if (!['png', 'jpeg', 'webp'].includes(format) || (pages && pages > 1)) throw new Error();
    output = await source.rotate().resize(2400, 1800, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 }).toBuffer();
  } catch {
    throw new BadRequestException('请上传可读取的静态 JPG、PNG 或 WebP 图片，不超过 3200 万像素。');
  }

  const id = randomUUID();
  await writeFile(filePath(id), output, { flag: 'wx', mode: 0o600 }).catch(() => {
    throw new ServiceUnavailableException('无法写入图片，请检查图片卷。');
  });
  try {
    return await editor.transaction(async db => {
      await editor.writer(db, req);
      const result = await db.query<Asset>(`INSERT INTO evidence.source AS s
        (id, title, object_key, mime_type, public_use_ref, valid_from, valid_until)
        VALUES ($1,$2,$3,'image/webp',$4,statement_timestamp(),$5) RETURNING ${columns}`,
        [id, title, `site/${id}.webp`, ref, until]);
      return result.rows[0]!;
    });
  } catch (error) {
    await unlink(filePath(id)).catch(() => {});
    throw error;
  }
}

export async function withdraw(db: PoolClient, id: string) {
  if (!uuid.test(id)) throw new NotFoundException();
  const result = await db.query(`UPDATE evidence.source SET withdrawn_at=statement_timestamp()
    WHERE id=$1 AND object_key=$2 AND withdrawn_at IS NULL`, [id, `site/${id}.webp`]);
  if (!result.rowCount) throw new NotFoundException('图片不存在或已撤回。');
}
