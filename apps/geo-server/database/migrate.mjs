import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

const client = new pg.Client({connectionTimeoutMillis: 8000});
const { GEO_CUSTOMER_ID:id, GEO_CUSTOMER_NAME:name, GEO_SERVICE_DIGEST:digest,
  GEO_READER_PASSWORD:reader, GEO_WRITER_PASSWORD:writer } = process.env;
try {
  if (!reader || !writer || new Set([reader, writer, process.env.PGPASSWORD]).size !== 3 ||
      !id || !name || !digest || !/^[a-f0-9]{64}$/.test(digest)) throw Error('invalid configuration');
  await client.connect();
  const query = (sql, values) => client.query(sql,values);
  await query('BEGIN');
  await query("SELECT pg_advisory_xact_lock(hashtext('geo-detector-migrations'))");
  await query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const dir = new URL('migrations/',import.meta.url);
  const files = (await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();
  const { rows:done } = await query('SELECT filename,sha256 FROM schema_migrations ORDER BY filename COLLATE "C"');
  if (!files.length || done.length > files.length) throw Error('missing migration');
  for (const [i, file] of files.entries()) {
    if (!/^\d{3}_[a-z_0-9]+\.sql$/.test(file) || !file.startsWith(String(i+1).padStart(3,'0')+'_')) throw Error('migration order');
    const sql = (await readFile(new URL(file,dir),'utf8')).replaceAll('\r\n','\n');
    const hash = createHash('sha256').update(sql).digest('hex');
    if (done[i]) {
      if (file !== done[i].filename || hash !== done[i].sha256) throw Error('migration changed');
      continue;
    }
    await query(sql);
    await query('INSERT INTO schema_migrations(filename,sha256) VALUES ($1,$2)',[file,hash]);
    console.log('应用 GEO 迁移',file);
  }
  for (const [role, password] of [['detection_reader',reader],['detection_writer',writer]]) {
    if (!(await query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role])).rowCount) {
      await query('CREATE ROLE '+role+' LOGIN PASSWORD '+pg.escapeLiteral(password));
    }
  }
  await query(`GRANT USAGE ON SCHEMA public TO detection_reader,detection_writer;
    GRANT SELECT ON customers,service_credentials,detection_runs,detection_items,usage_records,result_payloads TO detection_reader;
    GRANT SELECT,INSERT,UPDATE ON detection_runs,detection_items,result_payloads TO detection_writer;
    GRANT SELECT ON collectors,collector_attempts TO detection_reader;
    GRANT SELECT,INSERT,UPDATE ON collectors,collector_attempts TO detection_writer;
    GRANT DELETE ON result_payloads TO detection_writer;
    GRANT SELECT,INSERT ON usage_records TO detection_writer`);
  await query('INSERT INTO customers(id,name) VALUES ($1,$2) ON CONFLICT(id) DO UPDATE SET name=excluded.name',[id,name]);
  // Rotation never reassigns or revives a revoked credential.
  const old = (await query('SELECT customer_id,revoked_at FROM service_credentials WHERE digest=$1',[digest])).rows[0];
  if (old && (old.customer_id !== id || old.revoked_at)) throw Error('credential mismatch');
  if (!old) {
    await query('UPDATE service_credentials SET revoked_at=now() WHERE customer_id=$1 AND revoked_at IS NULL',[id]);
    await query('INSERT INTO service_credentials(customer_id,digest) VALUES ($1,$2)',[id,digest]);
  }
  await query('COMMIT');
  console.log('独立 GEO 存储已就绪');
} catch (error) {
  await client.query('ROLLBACK').catch(()=>{});
  console.error('独立 GEO 迁移失败，检查配置和迁移校验记录', error.code || '');
  process.exitCode=1;
} finally { await client.end(); }
