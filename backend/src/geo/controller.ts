import {
  BadRequestException, Controller, Get, Header, Headers, Logger, OnModuleDestroy, Param, NotFoundException,
  Query, ServiceUnavailableException,
} from '@nestjs/common';
import { identity, uuid } from './auth.js';
import { createHmac } from 'node:crypto';
import { Pool } from 'pg';
import { brands, dateRange, platforms, summarize, type Mention, type Platform, type Sample } from './metrics.js';

function scope(query: Record<string, unknown>, auth?: string) {
  const owner = identity(auth);
  const demo = owner === 'demo';
  const { days = '30', platform } = query;
  if (typeof days !== 'string' || !['7', '30', '90'].includes(days)
    || (platform !== undefined && !platforms.includes(platform as Platform))) {
    throw new BadRequestException('周期或平台无效');
  }
  let names: string[];
  try {
    names = brands(demo);
  } catch {
    throw new ServiceUnavailableException('请核对园所和竞品配置');
  }
  const dates = dateRange(Number(days));
  const params = [owner, names[0], dates[0], dates.at(-1), platform ?? null];
  return { owner, demo, names, dates, params, platform: platform as Platform | undefined };
}

const filter = `FROM geo.samples WHERE owner = $1 AND brand = $2
  AND day BETWEEN $3 AND $4 AND ($5::text IS NULL OR platform = $5)`;

const history = `SELECT id, status, created_at AS "createdAt", questions, platforms, finished, total, paused, issue
  FROM geo.history`;

@Controller('api/geo')
export class GeoController implements OnModuleDestroy {
  private readonly db = new Pool({
    user: 'geo_reader',
    password: createHmac('sha256', process.env.PGPASSWORD ?? '').update('geo-reader/v1').digest('hex'),
    max: 4, connectionTimeoutMillis: 3000, statement_timeout: 5000 });

  constructor() {
    this.db.on('error', () => Logger.warn('总览数据库连接已断开'));
  }

  async onModuleDestroy() {
    await this.db.end();
  }

  @Get('runs')
  @Header('Cache-Control', 'no-store')
  async history(@Headers('authorization') auth?: string, @Query('page') page: unknown = '1') {
    const owner = identity(auth, true);
    if (typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page)) throw new BadRequestException('页码无效');
    try {
      return (await this.db.query(`${history} WHERE owner=$1 ORDER BY created_at DESC, id LIMIT 20 OFFSET $2`,
        [owner, (Number(page) - 1) * 20])).rows;
    } catch { throw new ServiceUnavailableException('无法读取历史'); }
  }

  @Get('runs/:id')
  @Header('Cache-Control', 'no-store')
  async detail(@Param('id') id: string, @Headers('authorization') auth?: string) {
    const owner = identity(auth, true);
    if (!uuid.test(id)) throw new NotFoundException();
    try {
      const { rows } = await this.db.query(
        `SELECT h.*, COALESCE((SELECT jsonb_agg(payload ORDER BY question_index, platform)
          FROM geo.history_item WHERE run_id=h.id AND owner=$1),'[]') AS results
         FROM (${history} WHERE owner=$1 AND id=$2) h`, [owner, id]);
      if (!rows.length) throw new NotFoundException();
      return rows[0];
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new ServiceUnavailableException('无法读取批次');
    }
  }

  @Get('overview')
  @Header('Cache-Control', 'no-store')
  async overview(@Query() query: Record<string, unknown>, @Headers('authorization') auth?: string) {
    const { owner, demo, names, dates, params, platform } = scope(query, auth);
    try {
      const { rows } = await this.db.query<Sample>(
        `SELECT day::text, platform, question, mentions, citations, jsonb_array_length(sources) AS source_count ${filter}`, params);
      return { demo, operator: owner.includes('/'), connected: process.env.GEO_QA_ENABLED === 'true', ...summarize(rows, names, dates, platform) };
    } catch {
      throw new ServiceUnavailableException('暂时无法读取总览');
    }
  }

  @Get('answers')
  @Header('Cache-Control', 'no-store')
  async answers(@Query() query: Record<string, unknown>, @Headers('authorization') auth?: string) {
    const { params, names } = scope(query, auth);
    const { page = '1' } = query;
    if (typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page) || Number(page) > 10000) {
      throw new BadRequestException('页码无效');
    }
    try {
      const { rows } = await this.db.query(
        `SELECT day::text, platform, question, answer, citations, sources, mentions ${filter}
         ORDER BY day DESC, run_id, question_index, platform, question LIMIT 10 OFFSET $6`, [...params, (Number(page) - 1) * 10]);
      return rows.map(({ mentions, ...row }) => {
        const hit = (mentions as Mention[]).find(m => m.brand === names[0]);
        return { ...row, mentioned: !!hit, position: hit?.position ?? null, sentiment: hit?.sentiment ?? null };
      });
    } catch {
      throw new ServiceUnavailableException('暂时无法读取原话');
    }
  }
}
