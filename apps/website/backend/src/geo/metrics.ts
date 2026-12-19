export const platforms = ['deepseek', 'doubao', 'qwen', 'yuanbao', 'kimi', 'wenxin'] as const;
export type Platform = typeof platforms[number];
export type BrandProfile = { name: string; aliases: string[] };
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

export const brandKey = (name: string) => name.normalize('NFKC').replace(/[*_`]/g, '').trim().toLowerCase();

// Existing installations may have up to 19 competitors. Show all until an
// administrator explicitly saves a new list (including an empty one).
export function brands(competitors?: string[]) {
  const names = [process.env.SITE_NAME ?? '', ...(competitors ?? (process.env.GEO_COMPETITORS || '').split('|'))];
  const keys = new Set<string>();
  const unique = names.map(name => name.trim()).filter(name => {
    const key = brandKey(name);
    if (!key || keys.has(key)) return false;
    keys.add(key);
    return true;
  });
  if (!brandKey(names[0]!) || unique.length > 20 || unique.some(name => name.length > 100)) {
    throw new Error('园所配置无效');
  }
  return unique;
}

export function dateRange(days: number, now = Date.now()) {
  const end = now + 8 * 3600000;
  return Array.from({ length: days }, (_, i) =>
    new Date(end - (days - 1 - i) * 86400000).toISOString().slice(0, 10));
}

export const percent = (count: number, total: number) => total ? Math.round(count * 1000 / total) / 10 : 0;

export function metrics(rows: Pick<Sample, 'mentions'>[], brand: string) {
  const hits = rows.flatMap(row => row.mentions.filter(m => m.brand === brand));
  const top = (limit: number) => percent(hits.filter(m => m.position && m.position <= limit).length, rows.length);
  return {
    total: rows.length, mentions: hits.length, rate: percent(hits.length, rows.length),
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
  for (const row of rows) {
    for (const hit of row.mentions) {
      if (hit.brand === brand) sentiment[hit.sentiment ?? 'unknown']++;
    }
    for (const link of row.citations) {
      const host = new URL(link).hostname.replace(/^www\./, '');
      domains.set(host, (domains.get(host) ?? 0) + 1);
    }
  }
  return {
    brand, start: dates[0], end: dates.at(-1), questions: new Set(rows.map(row => row.question)).size,
    ranking, sentiment, sourceCount: rows.reduce((sum, row) => sum + (row.source_count ?? 0), 0),
    trend: dailyRates(rows, ranking, dates).map(({ day, rates }) => ({ day, rates })),
    platforms: platforms.filter(p => !selected || selected === p).map(platform => ({
      platform, ...metrics(rows.filter(row => row.platform === platform), brand),
    })),
    citations: Array.from(domains, ([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain)),
  };
}

type BrandSample = Pick<Sample, 'platform' | 'day' | 'mentions'>;

function dailyRates(rows: BrandSample[], ranking: { brand: string }[], dates: string[]) {
  const byDay = new Map<string, { total: number; hits: Map<string, number> }>();
  for (const row of rows) {
    const daily = byDay.get(row.day) ?? { total: 0, hits: new Map<string, number>() };
    daily.total++;
    for (const hit of row.mentions) {
      daily.hits.set(hit.brand, (daily.hits.get(hit.brand) ?? 0) + 1);
    }
    byDay.set(row.day, daily);
  }
  return dates.map(day => {
    const daily = byDay.get(day);
    return {
      day, total: daily?.total ?? 0,
      rates: ranking.map(item => daily ? percent(daily.hits.get(item.brand) ?? 0, daily.total) : null),
    };
  });
}

export function compareBrands(rows: BrandSample[], names: string[], dates: string[], selected: Platform[]) {
  // The query already restricts the sample to the selected platforms. Pool answers, never percentages.
  const groups = selected.map(platform => ({ platform, samples: rows.filter(r => r.platform === platform) }));
  const ranking = names.map(brand => ({
    brand, ...metrics(rows, brand),
    platforms: groups.map(({ platform, samples }) => ({ platform, ...metrics(samples, brand) })),
  }));
  return {
    brand: names[0]!, start: dates[0]!, end: dates.at(-1)!, total: rows.length,
    ranking, trend: dailyRates(rows, ranking, dates),
  };
}
