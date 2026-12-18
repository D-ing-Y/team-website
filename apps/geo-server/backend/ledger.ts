import { Collectors } from './collectors.js';
import { Customers, type CustomerKind } from './customers.js';
import { ConflictException, ForbiddenException, GoneException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { required } from '../../../packages/shared/config.js';
import type { Platform, Result } from '../../../packages/contracts/types.js';

export type Task = { requestId: string; questions: string[]; platforms: Platform[] };
export const sha = (value: string) => createHash('sha256').update(value).digest('hex');
// Match PostgreSQL JSONB's text domain before checking the billing rule.
const cleanText = (value: string) => value.replace(/[\0\uD800-\uDFFF]/gu,'');
export const isValid = (result: Result) => result.answer_status === 'completed'
  && result.search_status === 'verified' && !!cleanText(result.answer).trim();

export class Ledger {
  readonly reader: Pool;
  private readonly writer: Pool;
  readonly collectors: Collectors;
  readonly customers: Customers;
  private cleanup?: NodeJS.Timeout;

  constructor(private readonly secret: string) {
    const pool = (user: string, password: string) => {
      const connection = new Pool({ user, password, connectionTimeoutMillis: 4000, statement_timeout: 8000, max: 5 });
      connection.on('error', () => console.warn('GEO 数据库连接中断'));
      return connection;
    };
    this.reader = pool('detection_reader', required('GEO_READER_PASSWORD'));
    this.writer = pool('detection_writer', required('GEO_WRITER_PASSWORD'));
    this.collectors = new Collectors(this.reader,this.writer);
    this.customers = new Customers(this.reader,this.transaction.bind(this));
  }

  private async transaction<T>(op: (db: PoolClient) => Promise<T>) {
    const db = await this.writer.connect();
    try {
      await db.query('BEGIN');
      const value = await op(db);
      await db.query('COMMIT');
      return value;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { db.release(); }
  }

  async onModuleInit() {
    // One process owns the platform accounts. Never resend an ambiguous in-flight question.
    await this.transaction(async db => {
      await db.query(`UPDATE detection_items SET state='done',finished_at=now(),reason='interrupted'
        WHERE state <> 'done'`);
      await db.query(`UPDATE detection_runs SET status='interrupted',finished=total,ended_at=now()
        WHERE status='running'`);
    });
    await this.purge();
    this.cleanup = setInterval(() => void this.purge().catch(() => console.warn('原文清理待重试')), 60_000);
    this.cleanup.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.cleanup);
    await Promise.all([this.reader.end(), this.writer.end()]);
  }

  async purge() {
    await this.writer.query(`DELETE FROM result_payloads p USING detection_runs r
      WHERE (p.customer_id,p.request_id)=(r.customer_id,r.request_id)
        AND r.ended_at <= now()-interval '7 days'`);
  }

  async customer(header?: string, sourceIp?: string): Promise<{id:string;version:number;paused:boolean}> {
    if (!header || !/^Bearer [a-f0-9]{64}$/.test(header)) throw new UnauthorizedException();
    const {rows} = await this.reader.query(`SELECT c.id,c.version,c.paused,c.allowed_ips FROM service_credentials s
      JOIN customers c ON c.id=s.customer_id WHERE c.enabled AND s.digest=$1 AND s.revoked_at IS NULL`,
    [sha(header.slice(7))]);
    if (!rows.length) throw new UnauthorizedException();
    const {id,version,paused,allowed_ips} = rows[0];
    if (allowed_ips.length && (!sourceIp || !allowed_ips.includes(sourceIp))) throw new ForbiddenException();
    return {id,version,paused};
  }

  private fingerprint({questions, platforms}: Task) {
    return createHmac('sha256', this.secret).update(JSON.stringify([questions, platforms])).digest('hex');
  }

  async exists(customer: string, task: Task) {
    const { rows } = await this.reader.query(
      'SELECT fingerprint FROM detection_runs WHERE customer_id=$1 AND request_id=$2', [customer,task.requestId]);
    if (!rows.length) return false;
    if (rows[0].fingerprint !== this.fingerprint(task)) throw new ConflictException('请求编号已使用');
    return true;
  }

  async create(customer: string, task: Task, version: number) {
    const {requestId,questions,platforms} = task;
    return this.transaction(async db => {
      // Platform checks can take time. Serialize admission with access changes,
      // including IP edits and key rotation, without holding a lock during checks.
      const access = await db.query(`SELECT 1 FROM customers
        WHERE id=$1 AND version=$2 AND enabled AND NOT paused FOR SHARE`, [customer,version]);
      if (!access.rowCount) throw new ForbiddenException();
      const run = await db.query(`INSERT INTO detection_runs(customer_id,request_id,fingerprint,platforms,total)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING request_id`,
      [customer,requestId,this.fingerprint(task),platforms,questions.length * platforms.length]);
      if (!run.rowCount) throw new ConflictException('检测任务处理中');
      await db.query(`INSERT INTO detection_items(customer_id,request_id,question_index,platform,state)
        SELECT $1,$2,i,p,'waiting' FROM generate_series(0,$3::int-1) i CROSS JOIN unnest($4::text[]) p`,
      [customer,requestId,questions.length,platforms]);
      await db.query(`INSERT INTO result_payloads(customer_id,request_id,question_index,platform,question)
        SELECT customer_id,request_id,question_index,platform,($3::text[])[question_index+1]
        FROM detection_items WHERE customer_id=$1 AND request_id=$2`, [customer,requestId,questions]);
    });
  }

  // The worker owns the reversible pause. Only final results enter the payload and usage transaction.
  async pause(customer:string,id:string,platform:Platform,index:number,reason:string) {
    await this.writer.query(`UPDATE detection_items SET state='paused', reason=$5
      WHERE customer_id=$1 AND request_id=$2 AND question_index=$3 AND platform=$4 AND state<>'done'`,
      [customer,id,index,platform,/^[a-z_0-9]{1,64}$/.test(reason) ? reason : 'request_failed']);
  }

  async record(customer: string, id: string, result: Result) {
    const valid = isValid(result);
    const key = [customer,id,result.question_index,result.platform];
    const reason = valid ? null : result.error && /^[a-z_0-9]{1,64}$/.test(result.error)
      ? result.error : result.answer_status === 'completed' ? 'unverified' : 'request_failed';
    await this.transaction(async db => {
      const update = await db.query(`UPDATE detection_items SET state='done',valid=$5,reason=$6,finished_at=now()
        WHERE customer_id=$1 AND request_id=$2 AND question_index=$3 AND platform=$4 AND state<>'done'`,
      [...key,valid,reason]);
      if (!update.rowCount) return;
      await db.query(`UPDATE result_payloads SET result=$5
        WHERE customer_id=$1 AND request_id=$2 AND question_index=$3 AND platform=$4`,
      [...key,JSON.stringify(result, (_,v) => typeof v==='string' ? cleanText(v) : v)]);
      if (valid) await db.query(`INSERT INTO usage_records(customer_id,request_id,question_index,platform)
        VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, key);
      await db.query(`UPDATE detection_runs SET finished=finished+1,
        ended_at=CASE WHEN finished+1=total THEN now() END,
        status=CASE WHEN finished+1=total THEN 'completed' ELSE 'running' END
        WHERE customer_id=$1 AND request_id=$2`, [customer,id]);
    });
  }

  async read(customer: string, id: string) {
    const {rows} = await this.reader.query(`SELECT r.total,r.finished,r.status,
      r.acknowledged_at IS NOT NULL OR r.ended_at<=now()-interval '7 days' AS expired,
      COALESCE((SELECT jsonb_agg(CASE WHEN i.reason='interrupted' THEN
          jsonb_build_object('question_index',p.question_index,'platform',p.platform,'question',p.question,
          'answer_status','failed','error','interrupted','search_status','unverified','answer','',
          'channel',CASE WHEN p.platform='deepseek' THEN 'official_api' ELSE 'consumer_web' END,
          'search_evidence',null,'sources','[]'::jsonb) ELSE p.result END ORDER BY p.question_index,p.platform)
        FROM result_payloads p JOIN detection_items i USING(customer_id,request_id,question_index,platform)
        WHERE (p.customer_id,p.request_id)=(r.customer_id,r.request_id) AND (p.result IS NOT NULL OR i.reason='interrupted')),'[]') AS results,
      ARRAY(SELECT DISTINCT platform FROM detection_items i WHERE i.customer_id=r.customer_id
        AND i.request_id=r.request_id AND i.state='paused') AS paused_platforms
      FROM detection_runs r WHERE r.customer_id=$1 AND r.request_id=$2`,[customer,id]);
    if (!rows.length) throw new NotFoundException();
    const { expired, status, ...data } = rows[0];
    if (expired) throw new GoneException();
    return { run_id:id, status:status === 'running' ? 'running' : 'completed', ...data };
  }

  async acknowledge(customer: string, id: string) {
    return this.transaction(async db => {
      const {rows} = await db.query(`SELECT status FROM detection_runs WHERE customer_id=$1 AND request_id=$2 FOR UPDATE`,
        [customer,id]);
      if (!rows.length) throw new NotFoundException();
      if (rows[0].status==='running') throw new ConflictException();
      await db.query(`UPDATE detection_runs SET acknowledged_at=coalesce(acknowledged_at,now())
        WHERE customer_id=$1 AND request_id=$2`,[customer,id]);
      await db.query('DELETE FROM result_payloads WHERE customer_id=$1 AND request_id=$2',[customer,id]);
      return {ok:true};
    });
  }

  async tasks(page: number) {
    const {rows} = await this.reader.query(`SELECT request_id AS id,customer_id AS "customerId",c.name AS "customerName",
      r.created_at AS "createdAt",r.finished,r.total,r.platforms,r.status,r.acknowledged_at IS NOT NULL AS acknowledged,
      ARRAY(SELECT DISTINCT platform FROM detection_items i WHERE i.customer_id=r.customer_id
        AND i.request_id=r.request_id AND i.state='paused') AS paused,
      (SELECT count(*)::int FROM usage_records u WHERE u.customer_id=r.customer_id AND u.request_id=r.request_id) AS valid,
      COALESCE((SELECT jsonb_agg(issues) FROM (SELECT platform,reason,count(*)::int AS count
        FROM detection_items i WHERE i.customer_id=r.customer_id AND i.request_id=r.request_id
        AND reason IS NOT NULL GROUP BY platform,reason) issues),'[]') AS issues
      FROM detection_runs r JOIN customers c ON c.id=r.customer_id ORDER BY r.created_at DESC LIMIT 20 OFFSET $1`,
    [(page-1)*20]);
    const count = await this.reader.query("SELECT count(*)::int AS total,count(*) FILTER (WHERE status='running')::int AS running FROM detection_runs");
    return {items:rows,...count.rows[0]};
  }

  async usage(start: string, end: string, customer?: string, platform?: Platform, kind?: CustomerKind) {
    const customers = await this.reader.query('SELECT id,name,kind FROM customers ORDER BY created_at');
    const {rows} = await this.reader.query(`SELECT (i.finished_at AT TIME ZONE 'Asia/Shanghai')::date::text AS day,
      i.customer_id AS "customerId",c.name AS "customerName",i.platform,c.kind,
      COALESCE(sum(u.units),0)::int AS valid,count(*) FILTER(WHERE NOT i.valid)::int AS failed,count(*)::int AS total
      FROM detection_items i JOIN customers c ON c.id=i.customer_id
      LEFT JOIN usage_records u USING(customer_id,request_id,question_index,platform)
      WHERE i.finished_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
        AND i.finished_at < (($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
        AND ($3::uuid IS NULL OR i.customer_id=$3) AND ($4::text IS NULL OR i.platform=$4)
        AND ($5::text IS NULL OR c.kind=$5)
      GROUP BY 1,2,3,4,5 ORDER BY day DESC,3,4`, [start,end,customer || null,platform || null,kind || null]);
    return {customers:customers.rows,items:rows};
  }
}
