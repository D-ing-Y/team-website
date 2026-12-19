import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { metrics, percent, platforms, type Platform, type Sample } from './metrics.js';

export type MentionSample = Pick<Sample, 'day' | 'platform' | 'question' | 'mentions'>;

export function mentionFilters(query: Record<string, unknown>) {
  const { questionId } = query;
  if (questionId !== undefined && (typeof questionId !== 'string' || !/^[a-f0-9]{64}$/.test(questionId))) {
    throw new BadRequestException('问法标识无效');
  }
  return { selected: platformSelection(query), questionId };
}

export function platformSelection(query: Record<string, unknown>) {
  const list = query.platforms;
  if (list === undefined) return [...platforms];
  if (typeof list !== 'string' || query.platform !== undefined) throw new BadRequestException('平台参数无效');
  const values = list.split(',');
  const selected = platforms.filter(p => values.includes(p));
  if (selected.length !== values.length) throw new BadRequestException('平台无效或重复');
  return selected;
}

function trends(rows: MentionSample[], brand: string, dates: string[]) {
  // Accumulate counts before rounding. A quiet day must not dilute a weekly rate.
  const days = new Map(dates.map(day => [day, { day, total: 0, mentions: 0 }]));
  for (const row of rows) {
    const day = days.get(row.day)!;
    day.total++;
    if (row.mentions.some(m => m.brand === brand)) day.mentions++;
  }
  function periods(starts: (date: string) => boolean) {
    const result: { day: string; end: string; total: number; mentions: number }[] = [];
    for (const day of days.values()) {
      if (!result.length || starts(day.day)) result.push({ ...day, end: day.day });
      else {
        const last = result.at(-1)!;
        last.end = day.day;
        last.total += day.total;
        last.mentions += day.mentions;
      }
    }
    return result.map(p => ({ ...p, rate: p.total ? percent(p.mentions, p.total) : null }));
  }
  return {
    day: periods(() => true),
    week: periods(date => new Date(date).getUTCDay() === 1),
    month: periods(date => date.endsWith('-01')),
  };
}

export function mentionReport(samples: MentionSample[], names: string[], dates: string[],
  { selected, questionId }: { selected: Platform[]; questionId?: string }) {
  const brand = names[0]!;
  const byQuestion = new Map<string, MentionSample[]>();
  for (const row of samples) {
    const group = byQuestion.get(row.question) ?? [];
    if (selected.includes(row.platform)) group.push(row);
    byQuestion.set(row.question, group);
  }

  // Keep the question picker stable even when one platform has no valid answers.
  const options = [...byQuestion.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN')).map(question => ({
    id: createHash('sha256').update(question).digest('hex'), question,
  }));
  const byPlatform = (rows: MentionSample[]) => selected.map(platform => ({
    platform, ...metrics(rows.filter(r => r.platform === platform), brand),
  }));
  const filtered: MentionSample[] = [];
  const rows = options.flatMap(({ id, question }) => {
    const answers = byQuestion.get(question)!;
    if (!answers.length || (questionId && questionId !== id)) return [];
    for (const answer of answers) filtered.push(answer);
    const counts = names.map(name => answers.filter(a =>
      a.mentions.some(m => m.brand === name && m.position && m.position > 0)).length);
    const leaderCount = Math.max(...counts);
    return [{
      id, ...metrics(answers, brand), platforms: byPlatform(answers),
      leaders: names.filter((_, i) => leaderCount > 0 && counts[i] === leaderCount), leaderCount,
    }];
  });
  return {
    brand, start: dates[0], end: dates.at(-1), options, rows,
    summary: metrics(filtered, brand), platforms: byPlatform(filtered), trends: trends(filtered, brand, dates),
  };
}
