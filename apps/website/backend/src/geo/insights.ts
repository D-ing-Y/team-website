import { BadRequestException } from '@nestjs/common';
import { uuid } from './auth.js';
import { mentionFilters } from './mentions.js';
import { platforms, type Mention, type Platform } from './metrics.js';

export const evidenceKey = "(run_id::text || ':' || question_index::text || ':' || platform)";
export const questionKey = "encode(sha256(convert_to(question, 'UTF8')), 'hex')";

export function reportScope(query: Record<string, unknown>, byQuestion: boolean) {
  if (Object.keys(query).some(k => k !== 'days' && k !== 'platforms' && !(byQuestion && k === 'questionId'))) {
    throw new BadRequestException('不支持该筛选条件');
  }
  return mentionFilters(query);
}

export function evidenceIds(query: Record<string, unknown>) {
  const { ids } = query;
  if (Object.keys(query).length !== 1 || typeof ids !== 'string' || ids.length > 500) {
    throw new BadRequestException('请提供回答编号');
  }
  const page = ids.split(',');
  if (page.length > 10 || new Set(page).size !== page.length || page.some(id => {
    const parts = id.split(':');
    return parts.length !== 3 || !uuid.test(parts[0]!) || !/^[0-9]$/.test(parts[1]!)
      || !platforms.includes(parts[2] as Platform);
  })) throw new BadRequestException('回答编号或数量无效');
  return page;
}

export function presentAnswer({ mentions, ...row }: { mentions: Mention[] }, brand: string) {
  const hit = mentions.find(m => m.brand === brand);
  return { ...row, mentioned: !!hit, position: hit?.position ?? null, sentiment: hit?.sentiment ?? null };
}
