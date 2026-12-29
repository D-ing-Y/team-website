import { createHash, createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import pg from 'pg';

const root = resolve(process.env.DATABASE_DIR || '/app/database');
const db = new pg.Client({ connectionTimeoutMillis: 8000 });
const password = process.env.APP_DB_PASSWORD;

async function migrate() {
  await db.query("SELECT pg_advisory_xact_lock(hashtext('team-website-migrations'))");
  await db.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      filename text PRIMARY KEY,
      sha256 text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const { rows } = await db.query(
    'SELECT filename, sha256 FROM public.schema_migrations ORDER BY filename COLLATE "C"',
  );
  const directory = resolve(root, 'migrations');
  const files = (await readdir(directory)).filter(file => file.endsWith('.sql')).sort();
  if (!files.length || files.length < rows.length) throw new Error('迁移目录不完整');

  for (const [index, file] of files.entries()) {
    const prefix = String(index + 1).padStart(3, '0') + '_';
    if (!file.startsWith(prefix) || !/^\d{3}_[a-z0-9_]+\.sql$/.test(file)) {
      throw new Error('迁移编号必须连续且唯一，期望 ' + prefix + '，实际为 ' + file);
    }
    const sql = (await readFile(resolve(directory, file), 'utf8')).replaceAll('\r\n', '\n');
    const sha256 = createHash('sha256').update(sql).digest('hex');
    const previous = rows[index];
    if (previous) {
      if (previous.filename !== file || previous.sha256 !== sha256) {
        throw new Error('已执行的迁移被改动，请恢复原文件：' + previous.filename);
      }
      continue;
    }
    console.log('应用迁移', file);
    await db.query(sql);
    await db.query('INSERT INTO public.schema_migrations(filename, sha256) VALUES ($1, $2)', [file, sha256]);
  }

  const role = await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'website_reader'");
  if (!role.rowCount) {
    await db.query('CREATE ROLE website_reader LOGIN PASSWORD ' + pg.escapeLiteral(password));
  }
  await db.query('GRANT USAGE ON SCHEMA web TO website_reader');
  await db.query('GRANT SELECT ON web.servable_page TO website_reader');
  await db.query('GRANT SELECT ON web.servable_media TO website_reader');

  const editor = process.env.EDITOR_DB_PASSWORD;
  if (editor) {
    if (editor.length < 24 || [password, process.env.PGPASSWORD].includes(editor)) {
      throw new Error('请为编辑角色设置独立的随机密码');
    }
    if (!(await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'website_editor'")).rowCount) {
      await db.query('CREATE ROLE website_editor LOGIN PASSWORD ' + pg.escapeLiteral(editor));
    }
    // 现有发布函数按调用者权限执行。FOR SHARE 也要求目标表至少一列有 UPDATE 权限。
    await db.query(`
      GRANT USAGE ON SCHEMA web, content, evidence, core TO website_editor;
      GRANT USAGE ON SCHEMA education TO website_editor;
      GRANT SELECT, INSERT, UPDATE ON education.teacher, education.child, education.teaching,
        education.lesson, education.observation TO website_editor;
      GRANT DELETE ON education.observation TO website_editor;
      GRANT SELECT, INSERT (auth_subject, display_name), UPDATE (display_name) ON core.member TO website_editor;
      GRANT SELECT, INSERT (path, page_type), UPDATE (live_revision_id) ON web.page TO website_editor;
      GRANT SELECT, INSERT (page_id, version_no, title, body, author_id),
            UPDATE (published_at, published_by) ON content.revision TO website_editor;
      GRANT SELECT, INSERT ON content.revision_source TO website_editor;
      GRANT SELECT, INSERT (id, title, object_key, mime_type, public_use_ref, valid_from, valid_until),
            UPDATE (withdrawn_at) ON evidence.source TO website_editor;
      INSERT INTO core.member(auth_subject, display_name) VALUES ('site:editor', '园方编辑')
        ON CONFLICT (auth_subject) DO NOTHING;
    `);
  }

  await db.query('REVOKE SELECT ON geo.answer FROM website_reader');
  await db.query('REVOKE USAGE ON SCHEMA geo FROM website_reader');
  const geoReader = await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'geo_reader'");
  if (!geoReader.rowCount) {
    const readKey = createHmac('sha256', password).update('geo-reader/v1').digest('hex');
    await db.query('CREATE ROLE geo_reader LOGIN PASSWORD ' + pg.escapeLiteral(readKey));
  }
  await db.query('GRANT USAGE ON SCHEMA geo TO geo_reader');
  await db.query('GRANT SELECT ON geo.samples, geo.history, geo.history_item, geo.settings, geo.brand_settings TO geo_reader');

  const writer = process.env.GEO_DB_PASSWORD;
  if (writer) {
    if ([password, process.env.PGPASSWORD, editor].includes(writer)) throw new Error('采集账号需要独立密码');
    const existing = await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'geo_collector'");
    if (!existing.rowCount) {
      await db.query('CREATE ROLE geo_collector LOGIN PASSWORD ' + pg.escapeLiteral(writer));
    }
    await db.query('GRANT USAGE ON SCHEMA geo TO geo_collector');
    await db.query('REVOKE INSERT ON geo.collection FROM geo_collector');
    await db.query('GRANT SELECT, INSERT, UPDATE ON geo.run, geo.settings, geo.brand_settings TO geo_collector');
    await db.query('GRANT SELECT, INSERT, DELETE ON geo.result TO geo_collector');
  }
  if (process.env.SEED_DEMO === 'true') {
    await db.query(await readFile(resolve(root, 'seeds/admissions.sql'), 'utf8'));
  }
  // 旧版 GEO 样本只用于隔离验收，官网演示也可连接真实的检测服务。
  if (process.env.GEO_SEED_DEMO === 'true') {
    await db.query(await readFile(resolve(root, 'seeds/geo.sql'), 'utf8'));
  }
}

try {
  if (!password || !process.env.PGPASSWORD || password === process.env.PGPASSWORD) {
    throw new Error('请设置独立的管理员和业务账号密码');
  }
  await db.connect();
  await db.query('BEGIN');
  await migrate();
  await db.query('COMMIT');
  console.log('数据库迁移检查完成');
} catch (error) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('数据库初始化失败', error.code || error.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
