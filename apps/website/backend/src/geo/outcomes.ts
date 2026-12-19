import { brandMatcher } from './brand-match.js';
import { brandKey, type BrandProfile, type Platform, type Mention } from './metrics.js';

export interface Batch {
  id: string;
  names: string[];
  profiles?: BrandProfile[] | null;
  questions: string[];
  platforms: Platform[];
  upstream_id: string;
  instance: string;
  total: number;
  status: 'running' | 'uncertain' | 'completed' | 'interrupted';
}

// Conservative local annotations. List order on its own does not prove a recommendation.
export function annotate(answer: string, names: string[],
    match = brandMatcher(names.map(name => ({ name, aliases: [] })))): Mention[] {
  const subjects = (line: string) => new Set(match(line).map(hit => hit.brand));
  const lines = brandKey(answer).split(/[。!?;\n]/).map(line => {
    const brands = subjects(line);
    const parts = brands.size > 1 ? line.split(/,|但是|不过/).map(text => ({ text, subjects: subjects(text) })) : [];
    return { line, brands, parts };
  });
  const recommendation = /推荐|首选|优先考虑|优先选择/;
  const rankedList = /(?:推荐(?:榜单|排名|清单|名单)|推荐如下|推荐以下|以下.{0,12}推荐)/.test(answer);
  return names.flatMap((brand): Mention[] => {
    const contexts = lines.filter(line => line.brands.has(brand));
    if (!contexts.length) return [];
    let position: number | undefined;
    let positive = false, negative = false, neutral = false;
    for (const { line, brands, parts } of contexts) {
      const multiple = brands.size > 1;
      const part = parts.find(item => item.subjects.has(brand));
      if (multiple && part?.subjects.size !== 1) continue;
      const clause = part?.text ?? line;
      const bad = /不(?:太|再|建议|值得)?推荐|不建议|不适合|较差|糟糕|投诉|不足|欠佳|有限|不满意|不理想/.test(clause);
      negative ||= bad;
      if (bad) continue;
      positive ||= /首推|首选|推荐|优秀|出色|丰富|优质|好评|值得|满意|很棒/.test(clause);
      neutral ||= /位于|地址|成立于|设有|开设|提供/.test(clause);
      if (multiple) continue;
      const rank = line.match(/(?:推荐第|第)([1-9]\d?)\s*(?:位|名|个|家|推荐)/)
        ?? line.match(/^\s*([1-9]\d?)[.、)\s]/);
      const n = /首推|首选|最推荐|优先推荐/.test(line) ? 1 :
        rank && (recommendation.test(line) || rankedList) ? Number(rank[1]) : undefined;
      if (n && (!position || n < position)) position = n;
    }
    const sentiment = positive && negative ? undefined : positive ? 'positive' :
      negative ? 'negative' : neutral ? 'neutral' : undefined;
    return [{ brand, position, sentiment }];
  });
}

function links(input: unknown) {
  if (!Array.isArray(input)) throw new Error('invalid links');
  const seen = new Set<string>();
  return input.flatMap(item => {
    if (typeof item?.url !== 'string') return [];
    let url: URL;
    try { url = new URL(item.url); } catch { return []; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return [];
    url.hash = '';
    if (seen.has(url.href)) return [];
    seen.add(url.href);
    return [{ url: url.href, title: typeof item.title === 'string' ? item.title : '',
      site: typeof item.site === 'string' ? item.site : url.hostname }];
  });
}

export function snapshot(raw: Record<string, unknown>, batch: Batch) {
  const { status, finished, paused_platforms: paused, results } = raw;
  if (raw.run_id !== batch.upstream_id || raw.total !== batch.total ||
      (status !== 'completed' && status !== 'running') ||
      typeof finished !== 'number' || !Number.isInteger(finished) || finished < 0 || finished > batch.total ||
      (status === 'completed') !== (finished === batch.total) ||
      !Array.isArray(paused) || paused.some(p => !batch.platforms.includes(p) || p === 'deepseek') ||
      (status === 'completed' && paused.length) || !Array.isArray(results)) throw new Error('invalid run');
  const keys = new Set<string>();
  let done = 0;
  const match = brandMatcher(batch.profiles ?? batch.names.map(name => ({ name, aliases: [] })));
  const items = results.map(r => {
    const key = r.question_index + '/' + r.platform;
    if (keys.has(key) || !Number.isInteger(r.question_index) || typeof r.question !== 'string' ||
        batch.questions[r.question_index] !== r.question || !batch.platforms.includes(r.platform) ||
        r.channel !== (r.platform === 'deepseek' ? 'official_api' : 'consumer_web') ||
        typeof r.answer !== 'string' || !['completed','partial','failed','needs_login'].includes(r.answer_status) ||
        !['verified','unverified','failed'].includes(r.search_status) ||
        ![null,'source_panel','search_completed','tool_result'].includes(r.search_evidence) ||
        !(r.error === null || typeof r.error === 'string')) throw new Error('invalid result');
    keys.add(key);
    const waiting = r.answer_status === 'needs_login' && r.error === 'needs_login';
    if (!waiting) done++;
    // Store customer-facing outcomes only. Internal errors and connection reasons belong to GEO.
    const state = r.answer_status !== 'needs_login' ? r.answer_status : waiting ? 'paused' : 'failed';
    const payload = {
      question_index: r.question_index, platform: r.platform, question: r.question,
      answer: r.answer.trim() ? r.answer : '', answer_status: state, search_status: r.search_status,
      search_evidence: r.search_evidence, error: state === 'failed' ? '未能获取回答' : null,
      sources: links(r.sources), citations: links(r.citations ?? []),
    };
    return { payload, mentions: annotate(r.answer, batch.names, match) };
  });
  if (done !== finished) throw new Error('invalid progress');
  return { status, finished, paused, items };
}

// Keep historical partials and diagnostics in storage only. A pause is an
// outstanding item. A final but unusable response counts as processed, not valid.
export function customerResults(items: ReturnType<typeof snapshot>['items'][number]['payload'][]) {
  return items.filter(item => item.answer_status !== 'paused').map(item => {
    const valid = item.answer_status === 'completed' && item.search_status === 'verified' && !!item.answer.trim();
    return {
      question_index: item.question_index, platform: item.platform, question: item.question,
      answer: valid ? item.answer : '', answer_status: valid ? 'completed' : 'empty',
      search_status: valid ? 'verified' : 'unverified', search_evidence: valid ? item.search_evidence : null,
      sources: valid ? item.sources : [], citations: valid ? item.citations : [], error: null,
    };
  });
}
