import {
  BadRequestException, ConflictException, Logger, ServiceUnavailableException,
} from '@nestjs/common';
import { Pool } from 'pg';
import { uuid } from './auth.js';
import { brands, platforms } from './metrics.js';
import { Lianwen, MissingRun } from './provider.js';
import { snapshot, type Batch } from './outcomes.js';

export function submission(raw: unknown) {
  const { questions, platforms: selected, requestId } = (raw ?? {}) as Record<string, unknown>;
  if (!raw || Object.keys(raw).length !== 3 || typeof requestId !== 'string' || !uuid.test(requestId) ||
      !Array.isArray(questions) || !questions.length || questions.length > 10 ||
      questions.some(q => typeof q !== 'string' || !q.trim() || q.length > 4000 || q.includes('\0')) ||
      !Array.isArray(selected) || !selected.length || selected.length > 4 ||
      selected.some(p => !platforms.includes(p)) || new Set(selected).size !== selected.length) {
    throw new BadRequestException('请提交 1–10 道非空问题和 1–4 个不同平台');
  }
  return { questions, platforms: selected, requestId };
}

export class Sync {
  readonly db = new Pool({ max: 5, connectionTimeoutMillis: 3000, statement_timeout: 6000 });
  readonly current = new Lianwen(process.env.GEO_API_BASE_URL!, process.env.GEO_API_KEY);
  readonly previous = process.env.GEO_PREVIOUS_API_BASE_URL ?
    new Lianwen(process.env.GEO_PREVIOUS_API_BASE_URL, process.env.GEO_PREVIOUS_API_KEY) : undefined;
  private polling = new Set<string>();

  constructor() {
    this.db.on('error', () => Logger.warn('联问存储连接中断'));
  }

  async submit(owner: string, raw: unknown) {
    const { questions, platforms, requestId } = submission(raw);
    const { rows } = await this.db.query(
      `INSERT INTO geo.run (owner, request_id, names, questions, platforms, instance)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
      [owner, requestId, brands(false), questions, platforms, this.current.instance]);
    if (!rows[0]) {
      const prior = await this.db.query(
        'SELECT id FROM geo.run WHERE owner=$1 AND request_id=$2 AND questions=$3 AND platforms=$4',
        [owner, requestId, questions, platforms]);
      if (!prior.rows[0]) throw new ConflictException('已有任务运行或提交编号重复');
      return prior.rows[0];
    }
    const { id } = rows[0];
    try {
      const accepted = await this.current.request(owner, 'runs', 'POST', { questions, platforms });
      if (accepted.status !== 'running' || accepted.total !== questions.length * platforms.length ||
          typeof accepted.run_id !== 'string' || !uuid.test(accepted.run_id)) throw new Error('invalid receipt');
      await this.db.query(
        "UPDATE geo.run SET status='running', upstream_id=$2, updated_at=now() WHERE id=$1 AND status='submitting'",
        [id, accepted.run_id]);
    } catch (error) {
      const rejected = error instanceof ConflictException || error instanceof BadRequestException;
      await this.db.query(
        "UPDATE geo.run SET status=$2, issue=$3, updated_at=now() WHERE id=$1 AND status='submitting'",
        [id, rejected ? 'rejected' : 'uncertain', rejected ? error.message : '受理状态未知，请核实后再操作，系统不会补发']);
      if (rejected) throw error;
    }
    return { id };
  }

  async save(batch: Batch, raw: Record<string, unknown>) {
    const data = snapshot(raw, batch);
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE geo.run SET status=$2, finished=$3, paused=$4, issue=NULL, updated_at=now()
         WHERE id=$1 AND status='running' AND finished <= $3`,
        [batch.id, data.status, data.finished, data.paused]);
      if (updated.rowCount) {
        // Snapshots can briefly omit a pre-send login placeholder. Never remove finished results.
        await client.query(`DELETE FROM geo.result WHERE run_id=$1
          AND payload->>'answer_status'='needs_login' AND payload->>'error'='needs_login'`, [batch.id]);
        for (const { payload, mentions } of data.items) {
          await client.query(
            `INSERT INTO geo.result(run_id,question_index,platform,payload,mentions) VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (run_id,question_index,platform) DO NOTHING`,
            [batch.id, payload.question_index, payload.platform, payload, JSON.stringify(mentions)]);
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  private async poll(batch: Batch) {
    const api = [this.current, this.previous].find(client => client?.instance === batch.instance);
    try {
      if (!api) throw new ServiceUnavailableException();
      await this.save(batch, await api.request(batch.owner, 'runs/' + batch.upstream_id));
    } catch (error) {
      const lost = error instanceof MissingRun;
      const message = lost ? '联问批次已丢失或过期，保留已同步内容' :
        api ? '同步暂时失败，正在重试查询' : '请恢复原联问地址配置';
      await this.db.query(
        "UPDATE geo.run SET status=$2, issue=$3, updated_at=now() WHERE id=$1 AND status='running'",
        [batch.id, lost ? 'interrupted' : 'running', message]);
    }
  }

  async tick() {
    try {
      await this.db.query(`UPDATE geo.run SET status='uncertain', issue='提交中断，请人工核实，系统不会补发'
        WHERE status='submitting' AND created_at < now() - interval '2 minutes'`);
      const { rows } = await this.db.query<Batch>("SELECT * FROM geo.run WHERE status='running'");
      await Promise.all(rows.map(async batch => {
        if (this.polling.has(batch.id)) return;
        this.polling.add(batch.id);
        try { await this.poll(batch); }
        finally { this.polling.delete(batch.id); }
      }));
    } catch { Logger.warn('批次同步暂时不可用'); }
  }
}
