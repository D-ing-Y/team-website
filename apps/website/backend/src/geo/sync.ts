import {
  BadRequestException, ConflictException, Logger,
} from '@nestjs/common';
import { Pool } from 'pg';
import { customerOwner, uuid } from './auth.js';
import { DailyDetection } from './daily.js';
import { platforms, type Platform } from './metrics.js';
import { loadBrands } from './brand-settings.js';
import { ExpiredRun, GeoService, NotAccepted } from './provider.js';
import { snapshot, type Batch } from './outcomes.js';

function selection(raw: unknown) {
  const { questions, platforms: selected } = (raw ?? {}) as Record<string, unknown>;
  if (!raw || Object.keys(raw).length !== 3 ||
      !Array.isArray(questions) || questions.length > 10 ||
      questions.some(q => typeof q !== 'string' || !q.trim() || q.length > 4000 || q.includes('\0') || /\p{Surrogate}/u.test(q)) ||
      !Array.isArray(selected) || selected.length > platforms.length ||
      selected.some(p => !platforms.includes(p)) || new Set(selected).size !== selected.length) {
    throw new BadRequestException('请核对问题内容和平台');
  }
  return { questions: questions as string[], platforms: selected as Platform[] };
}

export function submission(raw: unknown) {
  const chosen = selection(raw);
  const { requestId } = raw as Record<string, unknown>;
  if (typeof requestId !== 'string' || !uuid.test(requestId) || !chosen.questions.length || !chosen.platforms.length) {
    throw new BadRequestException(`请提交检测编号、1–10 道非空问题和 1–${platforms.length} 个不同平台`);
  }
  return { ...chosen, requestId: requestId.toLowerCase() };
}

export function settings(raw: unknown) {
  const chosen = selection(raw);
  const { version } = raw as Record<string, unknown>;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version >= 2147483647) {
    throw new BadRequestException('请核对设置版本');
  }
  return { ...chosen, version };
}

export class Sync {
  readonly owner = customerOwner();
  readonly db = new Pool({ max: 5, connectionTimeoutMillis: 3000, statement_timeout: 6000 });
  readonly current = new GeoService(process.env.GEO_API_BASE_URL!, process.env.GEO_API_KEY);
  readonly previous = process.env.GEO_PREVIOUS_API_BASE_URL ?
    new GeoService(process.env.GEO_PREVIOUS_API_BASE_URL, process.env.GEO_PREVIOUS_API_KEY) : undefined;
  private polling = new Set<string>();
  private readonly daily = process.env.GEO_DAILY_DETECTION === 'true' ? new DailyDetection() : undefined;

  constructor() {
    this.db.on('error', () => Logger.warn('检测存储连接中断'));
  }

  async saveSettings(raw: unknown) {
    const { questions, platforms, version } = settings(raw);
    const params = [this.owner, questions, platforms];
    const fields = 'RETURNING questions, platforms, version, updated_at AS "updatedAt"';
    const result = version === 0
      ? await this.db.query(`INSERT INTO geo.settings (owner, questions, platforms)
          VALUES ($1,$2,$3) ON CONFLICT DO NOTHING ` + fields, params)
      : await this.db.query(`UPDATE geo.settings SET questions=$2, platforms=$3, version=version+1, updated_at=now()
          WHERE owner=$1 AND version=$4 ` + fields, [...params, version]);
    if (!result.rowCount) throw new ConflictException('设置已更新，请重新读取');
    return result.rows[0];
  }

  async submit(raw: unknown) {
    const { questions, platforms, requestId } = submission(raw);
    const { names, profiles } = await loadBrands(this.db, this.owner);
    // The customer gets a local receipt immediately. A null upstream_id means
    // this row is queued and we know that no POST was accepted.
    const { rows } = await this.db.query(
      `INSERT INTO geo.run (owner, request_id, names, questions, platforms, instance, profiles)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
      [this.owner, requestId, names, questions, platforms, this.current.instance, JSON.stringify(profiles)]);
    if (!rows[0]) {
      const prior = await this.db.query(
        'SELECT id FROM geo.run WHERE owner=$1 AND request_id=$2 AND questions=$3 AND platforms=$4',
        [this.owner, requestId, questions, platforms]);
      if (!prior.rows[0]) throw new ConflictException('已有检测进行中或提交编号重复');
      return prior.rows[0];
    }
    return rows[0];
  }

  private service(instance: string) {
    return [this.current, this.previous].find(client => client?.instance === instance);
  }

  private async dispatch() {
    // Claim durably before network I/O. A crash from this point on can only
    // lead to a GET by the original UUID, even if the POST receipt was lost.
    const { rows } = await this.db.query<Omit<Batch, 'names' | 'status'>>(`
      UPDATE geo.run SET upstream_id=request_id, status='uncertain', updated_at=now()
      WHERE owner=$1 AND status='submitting' AND upstream_id IS NULL
        AND created_at > now()-interval '10 minutes'
      RETURNING id, upstream_id, instance, questions, platforms, total`, [this.owner]);
    const batch = rows[0];
    if (!batch) return;
    const { id, upstream_id: requestId, questions, platforms } = batch;
    this.polling.add(id);
    try {
      const api = this.service(batch.instance);
      if (!api) throw new NotAccepted();
      const accepted = await api.request('runs', 'POST', { requestId, questions, platforms });
      if (accepted.status !== 'running' || accepted.total !== batch.total || accepted.run_id !== requestId) return;
      await this.db.query(
        "UPDATE geo.run SET status='running', updated_at=now() WHERE id=$1 AND status='uncertain'", [id]);
    } catch (error) {
      if (error instanceof NotAccepted) {
        // Explicit rejection / no connection: keep this same request in the local queue.
        await this.db.query(`UPDATE geo.run SET status='submitting', upstream_id=NULL
          WHERE id=$1 AND status='uncertain'`, [id]);
      } else if (error instanceof BadRequestException) {
        await this.db.query("UPDATE geo.run SET status='rejected' WHERE id=$1 AND status='uncertain'", [id]);
      }
      // All other outcomes remain uncertain. Never POST again.
    } finally {
      this.polling.delete(id);
    }
  }

  async save(batch: Batch, raw: Record<string, unknown>) {
    const data = snapshot(raw, batch);
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE geo.run SET status=$2, finished=$3, paused=$4, issue=NULL, updated_at=now()
         WHERE id=$1 AND owner=$5 AND finished <= $3
           AND (status IN ('running','uncertain') OR (status='interrupted' AND $2='completed'))`,
        [batch.id, data.status, data.finished, data.paused, this.owner]);
      if (updated.rowCount) {
        // Replace pre-send pauses only. Never remove a finished result on a stale snapshot.
        await client.query(`DELETE FROM geo.result WHERE run_id=$1
          AND payload->>'answer_status'='paused'`, [batch.id]);
        // One insert per snapshot, including a full batch.
        await client.query(
          `INSERT INTO geo.result(run_id,question_index,platform,payload,mentions)
           SELECT $1, (payload->>'question_index')::int, payload->>'platform', payload, mentions
           FROM jsonb_to_recordset($2::jsonb) AS result(payload jsonb, mentions jsonb)
           ON CONFLICT (run_id,question_index,platform) DO NOTHING`,
          [batch.id, JSON.stringify(data.items)]);
      }
      await client.query('COMMIT');
      return !!updated.rowCount && data.status === 'completed';
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  private async poll(batch: Batch) {
    const api = this.service(batch.instance);
    const path = 'runs/' + batch.upstream_id;
    if (batch.status === 'interrupted') {
      const claimed = await this.db.query(`UPDATE geo.run SET updated_at=now() WHERE owner=$1 AND id=$2
        AND status='interrupted' AND updated_at<=now()-interval '1 minute'`, [this.owner, batch.id]);
      if (!claimed.rowCount) return;
    }
    let committed = batch.status === 'completed';
    try {
      if (!api) throw new Error('unknown detection service');
      if (!committed) committed = await this.save(batch, await api.request(path));
      // A lost ACK response must never revert a committed result. The next tick retries ACK only.
      if (committed) {
        const ack = await api.request(path + '/ack', 'POST');
        if (ack.ok !== true) throw new Error('missing receipt');
        await this.db.query(
          "UPDATE geo.run SET acknowledged_at=now() WHERE owner=$1 AND id=$2 AND status='completed' AND acknowledged_at IS NULL",
          [this.owner, batch.id]);
      }
    } catch (error) {
      if (committed) {
        Logger.warn('检测已保存，稍后重试接收确认');
        return;
      }
      // Keep the time of the last successful read. Release the customer slot
      // after 10 minutes offline but allow late results until upstream expiry.
      const expired = error instanceof ExpiredRun;
      await this.db.query(
        `UPDATE geo.run SET status='interrupted', issue=$3, updated_at=now()
         WHERE id=$1 AND owner=$2 AND status IN ('running','uncertain','interrupted')
           AND ($4 OR updated_at <= now()-interval '10 minutes')`,
        [batch.id, this.owner, expired ? null : '待补取', expired]);
    }
  }

  async tick(clock = Date.now) {
    try {
      // A previous collector version may have crashed during submission with
      // upstream_id already set. Such rows are query-only too.
      await this.db.query(`UPDATE geo.run
        SET status=CASE WHEN upstream_id IS NULL THEN 'rejected' ELSE 'uncertain' END
        WHERE owner=$1 AND status='submitting' AND (upstream_id IS NOT NULL
          OR created_at <= now()-interval '10 minutes')`, [this.owner]);
      await this.daily?.check(this, clock);
      await this.dispatch();
      const { rows } = await this.db.query<Batch>(
        `SELECT id, names, profiles, questions, platforms, upstream_id, instance, total, status
         FROM geo.run WHERE owner=$1 AND (status IN ('running','uncertain') OR
           (status='interrupted' AND issue='待补取' AND created_at > now()-interval '7 days'
             AND updated_at <= now()-interval '1 minute') OR
           (status='completed' AND acknowledged_at IS NULL AND updated_at > now()-interval '7 days'))`, [this.owner]);
      await Promise.all(rows.map(async batch => {
        if (this.polling.has(batch.id)) return;
        this.polling.add(batch.id);
        try { await this.poll(batch); }
        finally { this.polling.delete(batch.id); }
      }));
    } catch { Logger.warn('批次同步暂时不可用'); }
  }
}
