export const platforms = ['deepseek', 'doubao', 'qwen', 'yuanbao'] as const;
export type Platform = typeof platforms[number];
export type Mention = {
  brand: string;
  position?: number | null;
  sentiment?: 'positive' | 'neutral' | 'negative';
};
export type Sample = {
  platform: Platform;
  day: string;
  question: string;
  mentions: Mention[];
  citations: string[];
  source_count?: number;
};

export function brands(demo: boolean) {
  if (demo) return ['星芽幼儿园', '云朵幼儿园', '青禾幼儿园'];
  const names = [process.env.SITE_NAME ?? '', ...(process.env.GEO_COMPETITORS || '').split('|')];
  const unique = [...new Set(names.map(name => name.trim()).filter(Boolean))];
  if (!names[0]?.trim() || unique.length > 20 || unique.some(name => name.length > 100)) {
    throw new Error('园所配置无效');
  }
  return unique;
}

export function dateRange(days: number, now = Date.now()) {
  const end = now + 8 * 3600000;
  return Array.from({ length: days }, (_, i) =>
    new Date(end - (days - 1 - i) * 86400000).toISOString().slice(0, 10));
}

function metrics(rows: Sample[], brand: string) {
  const hits = rows.flatMap(row => row.mentions.filter(m => m.brand === brand));
  const percent = (count: number) => rows.length ? Math.round(count * 1000 / rows.length) / 10 : 0;
  const top = (limit: number) => percent(hits.filter(m => m.position && m.position <= limit).length);
  return {
    total: rows.length, mentions: hits.length, rate: percent(hits.length),
    recommended: top(Infinity), first: top(1), top3: top(3), top5: top(5),
  };
}

export function summarize(rows: Sample[], names: string[], dates: string[], selected?: Platform) {
  const brand = names[0]!;
  const sorted = names.map(name => ({ brand: name, ...metrics(rows, name) }))
    .sort((a, b) => b.mentions - a.mentions);
  const ranking = sorted.map(item => ({
    ...item, rank: item.mentions ? sorted.findIndex(x => x.mentions === item.mentions) + 1 : null,
  }));
  const sentiment = { positive: 0, neutral: 0, negative: 0, unknown: 0 };
  const domains = new Map<string, number>();
  const byDay = new Map<string, Sample[]>();
  for (const row of rows) {
    const daily = byDay.get(row.day) ?? [];
    daily.push(row);
    byDay.set(row.day, daily);
    const hit = row.mentions.find(m => m.brand === brand);
    if (hit) sentiment[hit.sentiment ?? 'unknown']++;
    for (const link of row.citations) {
      const host = new URL(link).hostname.replace(/^www\./, '');
      domains.set(host, (domains.get(host) ?? 0) + 1);
    }
  }
  return {
    brand, start: dates[0], end: dates.at(-1), questions: new Set(rows.map(row => row.question)).size,
    ranking, sentiment, sourceCount: rows.reduce((sum, row) => sum + (row.source_count ?? 0), 0),
    trend: dates.map(day => {
      const daily = byDay.get(day);
      return { day, rates: ranking.map(item => daily ? metrics(daily, item.brand).rate : null) };
    }),
    platforms: platforms.filter(p => !selected || selected === p).map(platform => ({
      platform, ...metrics(rows.filter(row => row.platform === platform), brand),
    })),
    citations: Array.from(domains, ([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain)),
  };
}
