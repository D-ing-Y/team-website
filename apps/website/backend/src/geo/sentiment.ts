import type { SentimentSample, Mood } from '../../../shared/insights.js';
import type { SentimentReport } from '../../../shared/sentiment.js';
import { brandMatcher, type BrandMatcher } from './brand-match.js';

// The annotation for the current monitoring list is authoritative. Terms explain it, never replace it.
const terms = {
  positive: /最推荐|优先推荐|值得推荐|首推|首选|推荐|优秀|出色|丰富|优质|好评|值得|满意|很棒|专业|贴心|细致|经验丰富|环境优美|设施齐全|师资雄厚|口碑好|性价比高/g,
  negative: /不(?:太|再|建议|值得)?推荐|不建议|不适合|不值得|较差|糟糕|投诉|不足|欠佳|有限|不满意|不理想|不便|偏高|拥挤|隐患|收费高/g,
};
const plain = (text: string) => text.normalize('NFKC').replace(/[*_\x60]/g, '').toLowerCase();

function countTerms(text: string, brand: string, match: BrandMatcher, mood: 'positive' | 'negative', counts: Map<string, number>) {
  const unique = new Set<string>();
  for (const clause of text.split(/[。！？!?；;，,\n]|但是|不过|而非/)) {
    const hits = match(clause);
    if (!hits.length || hits.some(hit => hit.brand !== brand)) continue;
    let context = '', start = 0;
    for (const { index, label } of hits) {
      context += clause.slice(start, index) + ' ';
      start = index + label.length;
    }
    context += clause.slice(start);
    if (mood === 'positive' && context.match(terms.negative)) continue;
    for (const word of context.match(terms[mood]) ?? []) unique.add(word);
  }
  // An answer contributes at most once per term, even in a repeated list.
  for (const word of unique) counts.set(word, (counts.get(word) ?? 0) + 1);
}

function wordList(counts: Map<string, number>) {
  return Array.from(counts, ([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, 'zh-CN'));
}

function excerpt(answer: string, brand: string, match: BrandMatcher) {
  const text = answer.trim().replace(/[*_\x60]/g, '').replace(/\s+/g, ' ');
  const index = match(plain(text)).find(hit => hit.brand === brand)?.index ?? 0;
  const start = Math.max(0, index - 35);
  const slice = Array.from(text.slice(start)).slice(0, 175).join('');
  return (start ? '…' : '') + slice + (start + slice.length < text.length ? '…' : '');
}

export function sentimentReport(samples: SentimentSample[], brand: string, dates: string[],
    match = brandMatcher([{ name: brand, aliases: [] }])): SentimentReport {
  const trend = dates.map(day => ({ day, total: 0, positive: 0, negative: 0 }));
  const byDay = new Map(trend.map(point => [point.day, point]));
  const counts = { positive: 0, neutral: 0, negative: 0, unknown: 0 };
  const evidence: SentimentReport['evidence'] = { positive: [], neutral: [], negative: [], unknown: [] };
  const selected = new Map<Mood, SentimentSample>();
  const words = { positive: new Map<string, number>(), negative: new Map<string, number>() };
  let mentions = 0;
  for (const sample of samples) {
    if (!sample.mentioned) continue;
    const mood = sample.sentiment;
    const point = byDay.get(sample.day)!;
    mentions++;
    counts[mood]++;
    evidence[mood].push(sample.id);
    point.total++;
    if (mood === 'positive' || mood === 'negative') {
      point[mood]++;
      countTerms(plain(sample.answer), brand, match, mood, words[mood]);
    }
    if (sample.day > (selected.get(mood)?.day ?? '')) selected.set(mood, sample);
  }
  const excerpts = Array.from(selected, ([mood, { day, platform, answer }]) =>
    ({ mood, day, platform, text: excerpt(answer, brand, match) })).sort((a, b) => b.day.localeCompare(a.day));
  return { total: samples.length, mentions, counts, trend, evidence, excerpts,
    words: { positive: wordList(words.positive), negative: wordList(words.negative) } };
}
