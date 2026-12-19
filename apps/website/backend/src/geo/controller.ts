import {
  BadRequestException, Controller, Get, Logger, OnModuleDestroy, Param, NotFoundException,
  Body, ConflictException, HttpCode, Post, Put, Query, Req, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { mentionFilters, mentionReport, platformSelection, type MentionSample } from './mentions.js';
import { citationReport } from './citations.js';
import { sentimentReport } from './sentiment.js';
import { factReport } from './facts.js';
import { evidenceIds, evidenceKey, questionKey, presentAnswer, reportScope } from './insights.js';
import type { InsightSample, SentimentSample } from '../../../shared/insights.js';
import { customerResults } from './outcomes.js';
import { EditorGuard, type EditorRequest } from '../editor.js';
import { loginName } from '../accounts.js';
import { customerOwner, GeoAdminGuard, relayKey, uuid } from './auth.js';
import { createHmac } from 'node:crypto';
import { Pool } from 'pg';
import { brands, compareBrands, dateRange, platforms, summarize, type Mention, type Platform, type Sample } from './metrics.js';

// Only these three operations cross into the writer. Never forward a browser URL,
// cookie or header. An uncertain submission is recovered by its original request ID.
async function relay(operation: 'settings' | 'runs' | 'platforms', body?: unknown) {
  const method = { settings: 'PUT', runs: 'POST', platforms: 'GET' }[operation];
  const unavailable = new ServiceUnavailableException(operation === 'runs'
    ? '未能确认提交结果，请先查看历史' : '检测服务暂时不可用');
  const response = await fetch('http://collector:3000/api/geo/' + operation, {
    method, redirect: 'error', signal: AbortSignal.timeout(operation === 'platforms' ? 70000 : 15000),
    headers: {
      authorization: 'Bearer ' + relayKey(), 'content-type': 'application/json',
      'x-expected-customer-id': process.env.GEO_CUSTOMER_ID ?? '',
    },
    body: JSON.stringify(body),
  }).catch(() => { throw unavailable; });
  if (response.status === 400) throw new BadRequestException('请核对检测参数');
  if (response.status === 409) throw new ConflictException(operation === 'settings'
    ? '设置已更新，请重新读取' : '已有检测进行中或提交编号重复');
  if (response.status !== (operation === 'runs' ? 202 : 200)) throw unavailable;
  return response.json().catch(() => { throw unavailable; });
}

function scope(query: Record<string, unknown>, selection?: Platform[]) {
  const owner = customerOwner();
  const { days = '30', platform } = query;
  if (typeof days !== 'string' || !['7', '30', '90'].includes(days)
    || (platform !== undefined && !platforms.includes(platform as Platform))) {
    throw new BadRequestException('周期或平台无效');
  }
  let names: string[];
  try {
    names = brands();
  } catch {
    throw new ServiceUnavailableException('请核对园所和竞品配置');
  }
  const dates = dateRange(Number(days));
  const params = [owner, names[0], dates[0], dates.at(-1), platform ? [platform] : selection ?? null];
  return { names, dates, params, platform: platform as Platform | undefined };
}

const filter = `FROM geo.samples WHERE owner = $1 AND brand = $2
  AND day BETWEEN $3 AND $4 AND ($5::text[] IS NULL OR platform = ANY($5))`;

// Legacy clients expect paused/issue. Keep the fields inert for all rows,
// including work in progress and snapshots created before this version.
const history = `SELECT id,
  CASE WHEN status IN ('submitting','uncertain','running') THEN 'running'
       WHEN status='completed' THEN 'completed' ELSE 'ended' END AS status,
  created_at AS "createdAt", questions, platforms, finished, total,
  ARRAY[]::text[] AS paused, NULL::text AS issue
  FROM geo.history`;

@Controller('api/geo')
@UseGuards(EditorGuard, GeoAdminGuard)
export class GeoController implements OnModuleDestroy {
  // The public website reader can see published pages only. Keep it separate from geo_reader.
  private readonly website = new Pool({ max: 2, connectionTimeoutMillis: 3000, statement_timeout: 4000 });
  private readonly db = new Pool({
    user: 'geo_reader',
    password: createHmac('sha256', process.env.PGPASSWORD ?? '').update('geo-reader/v1').digest('hex'),
    max: 4, connectionTimeoutMillis: 3000, statement_timeout: 5000 });

  constructor() {
    this.db.on('error', () => Logger.warn('总览数据库连接已断开'));
    this.website.on('error', () => Logger.warn('公开资料连接已断开'));
  }

  async onModuleDestroy() {
    await Promise.all([this.db.end(), this.website.end()]);
  }

  @Get('session')
  session(@Req() req: EditorRequest) {
    return { username: loginName(req.session.username) };
  }

  @Get('platforms')
  platforms() { return relay('platforms'); }

  @Put('settings')
  save(@Body() body: unknown) { return relay('settings', body); }

  @Post('runs')
  @HttpCode(202)
  submit(@Body() body: unknown) { return relay('runs', body); }

  @Get('settings')
  async settings() {
    const owner = customerOwner();
    try {
      const { rows } = await this.db.query(
        'SELECT questions, platforms, version, updated_at AS "updatedAt" FROM geo.settings WHERE owner=$1', [owner]);
      return rows[0] ?? { questions: [], platforms: [], version: 0, updatedAt: null };
    } catch { throw new ServiceUnavailableException('暂时无法读取设置'); }
  }

  @Get('runs')
  async history(@Query('page') page: unknown = '1') {
    const owner = customerOwner();
    if (typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page)) throw new BadRequestException('页码无效');
    try {
      return (await this.db.query(`${history} WHERE owner=$1 ORDER BY created_at DESC, id LIMIT 20 OFFSET $2`,
        [owner, (Number(page) - 1) * 20])).rows;
    } catch { throw new ServiceUnavailableException('无法读取历史'); }
  }

  @Get('runs/:id')
  async detail(@Param('id') id: string) {
    const owner = customerOwner();
    if (!uuid.test(id)) throw new NotFoundException();
    try {
      const { rows } = await this.db.query(
        `SELECT h.*, COALESCE((SELECT jsonb_agg(payload ORDER BY question_index, platform)
          FROM geo.history_item WHERE run_id=h.id AND owner=$1),'[]') AS results
         FROM (${history} WHERE owner=$1 AND id=$2) h`, [owner, id]);
      if (!rows.length) throw new NotFoundException();
      return { ...rows[0], results: customerResults(rows[0].results) };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new ServiceUnavailableException('无法读取批次');
    }
  }

  @Get('overview')
  async overview(@Query() query: Record<string, unknown>) {
    const { names, dates, params, platform } = scope(query);
    try {
      const { rows } = await this.db.query<Sample>(
        `SELECT day::text, platform, question, mentions, citations, jsonb_array_length(sources) AS source_count ${filter}`, params);
      return summarize(rows, names, dates, platform);
    } catch {
      throw new ServiceUnavailableException('暂时无法读取总览');
    }
  }

  @Get('brands')
  async comparison(@Query() query: Record<string, unknown>) {
    if (query.platform !== undefined) throw new BadRequestException('请使用 platforms 筛选平台');
    const selected = platformSelection(query);
    const { names, dates, params } = scope(query, selected);
    try {
      const { rows } = await this.db.query<Pick<Sample, 'day' | 'platform' | 'mentions'>>(
        `SELECT day::text, platform, mentions ${filter}`, params);
      return compareBrands(rows, names, dates, selected);
    } catch {
      throw new ServiceUnavailableException('暂时无法读取品牌对比');
    }
  }

  @Get('mentions')
  async mentions(@Query() query: Record<string, unknown>) {
    if (query.platform !== undefined) throw new BadRequestException('请使用 platforms 筛选平台');
    const { names, dates, params } = scope(query);
    const filters = mentionFilters(query);
    try {
      const { rows } = await this.db.query<MentionSample>(
        `SELECT day::text, platform, question, mentions ${filter}`, params);
      return mentionReport(rows, names, dates, filters);
    } catch {
      throw new ServiceUnavailableException('暂时无法读取提及率');
    }
  }

  @Get('sentiment')
  async sentiment(@Query() query: Record<string, unknown>) {
    const { selected, questionId } = reportScope(query, true);
    const { params, dates, names } = scope(query, selected);
    const brand = names[0]!;
    try {
      const { rows } = await this.db.query<Pick<SentimentSample, 'id'|'day'|'platform'|'question'|'questionId'|'answer'> & { mentions: Mention[] }>(
        `SELECT ${evidenceKey} AS id, day::text, platform, question, ${questionKey} AS "questionId",
          CASE WHEN $6::text IS NULL OR ${questionKey} = $6 THEN answer ELSE '' END AS answer, mentions
         ${filter} ORDER BY day DESC, run_id, question_index, platform`, [...params, questionId ?? null]);
      const questions = new Map<string, string>();
      const samples: SentimentSample[] = [];
      for (const { mentions, ...row } of rows) {
        questions.set(row.questionId, row.question);
        if (questionId && row.questionId !== questionId) continue;
        const hit = mentions.find(m => m.brand === brand);
        samples.push({ ...row, mentioned: !!hit, sentiment: hit?.sentiment ?? 'unknown' });
      }
      const report = sentimentReport(samples, brand, dates);
      const pages = report.mentions ? (await this.website.query<Parameters<typeof factReport>[2][number]>(
        'SELECT path, title, body FROM web.servable_page WHERE path=ANY($1::text[])',
        [['/about', '/visit', '/programs', '/admissions', '/day']])).rows : [];
      const options = [...questions].map(([id, question]) => ({ id, question }));
      return { brand, start: dates[0], end: dates.at(-1), options, ...report, facts: factReport(samples, brand, pages) };
    } catch {
      throw new ServiceUnavailableException('暂时无法读取情感分析');
    }
  }

  @Get('citations')
  async citations(@Query() query: Record<string, unknown>) {
    const { selected } = reportScope(query, false);
    const { params, dates, names } = scope(query, selected);
    try {
      // geo.samples supplies the eligibility checks. Only history_item retains citation titles.
      const { rows } = await this.db.query<Pick<InsightSample, 'id'|'questionId'|'question'|'citations'|'sources'>>(
        `SELECT s.id, s.question, s."questionId", s.sources, COALESCE(h.payload->'citations', '[]'::jsonb) AS citations
         FROM (SELECT ${evidenceKey} AS id, ${questionKey} AS "questionId", question, sources,
                      owner, run_id, question_index, platform, day ${filter}) s
         JOIN geo.history_item h USING (owner, run_id, question_index, platform)
         ORDER BY s.day DESC, s.id`, params);
      return { brand: names[0], start: dates[0], end: dates.at(-1), ...citationReport(rows) };
    } catch {
      throw new ServiceUnavailableException('暂时无法读取引用分析');
    }
  }

  @Get('evidence')
  async evidence(@Query() query: Record<string, unknown>) {
    const ids = evidenceIds(query);
    const { params, names } = scope({ days: '90' });
    try {
      const { rows } = await this.db.query(
        `SELECT day::text, platform, question, answer, citations, sources, mentions ${filter}
         AND run_id = ANY($6::uuid[]) AND ${evidenceKey} = ANY($7::text[])
         ORDER BY array_position($7::text[], ${evidenceKey})`, [...params, ids.map(id => id.split(':')[0]), ids]);
      return rows.map(row => presentAnswer(row, names[0]!));
    } catch {
      throw new ServiceUnavailableException('暂时无法读取分析原话');
    }
  }

  @Get('answers')
  async answers(@Query() query: Record<string, unknown>) {
    const { selected, questionId } = mentionFilters(query);
    const { params, names } = scope(query, selected);
    const { page = '1' } = query;
    if (typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page) || Number(page) > 10000) {
      throw new BadRequestException('页码无效');
    }
    try {
      const { rows } = await this.db.query(
        `SELECT day::text, platform, question, answer, citations, sources, mentions ${filter}
         AND ($6::text IS NULL OR ${questionKey} = $6)
         ORDER BY day DESC, run_id, question_index, platform, question LIMIT 10 OFFSET $7`,
        [...params, questionId ?? null, (Number(page) - 1) * 10]);
      return rows.map(row => presentAnswer(row, names[0]!));
    } catch {
      throw new ServiceUnavailableException('暂时无法读取原话');
    }
  }
}
