import type { CitationArticle, CitationQuestion, CitationReport, CitationSet } from '../../../shared/citations.js';
import type { InsightLink, InsightSample } from '../../../shared/insights.js';

const intents: [RegExp, string][] = [
  [/收费|费用|价格|多少钱|预算|学费|性价比/, '费用与预算'],
  [/入园|入托|招生|报名|学位|插班|入学|录取/, '招生与入园'],
  [/接送|路线|交通|距离|附近|周边|地铁|地址/, '位置与接送'],
  [/师资|老师|教师|安全|餐食|伙食|食谱|卫生|环境|设施/, '师资与环境'],
  [/课程|教学|活动|理念|特色|启蒙|阅读|艺术|参观|教育/, '课程与活动'],
  [/推荐|哪[个里家所]|选择|对比|口碑|评价|怎么样|好不好/, '择园与口碑'],
];

function canonical(link: InsightLink) {
  let url: URL;
  try { url = new URL(link.url); } catch { return; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
  url.hash = '';
  const domain = url.hostname.replace(/^www\./, '');
  const site = typeof link.site === 'string' ? link.site.trim() : '';
  const title = typeof link.title === 'string' ? link.title.trim() : '';
  return { url: url.href, domain, title, site: !site || site === url.hostname ? domain : site };
}

type Index = Map<string, CitationArticle>;

// The same URL can occur in both sets. Merge metadata only, never evidence or counts.
function record(index: Index, id: string, item: Omit<CitationArticle, 'ids'>) {
  const article: CitationArticle = index.get(item.url) ?? { ...item, ids: [] };
  if (!article.title) article.title = item.title;
  if (article.site === article.domain) article.site = item.site;
  // All links from an answer are visited together, so adjacent ids are duplicates.
  if (article.ids.at(-1) !== id) article.ids.push(id);
  index.set(item.url, article);
}

function ranked(index: Index): CitationSet {
  const articles = [...index.values()].sort((a, b) => b.ids.length - a.ids.length || a.url.localeCompare(b.url));
  return { total: articles.reduce((count, a) => count + a.ids.length, 0), articles };
}

type CitationSample = Pick<InsightSample, 'id' | 'questionId' | 'question' | 'citations' | 'sources'>;

export function citationReport(samples: CitationSample[]): CitationReport {
  const questions = new Map<string, CitationQuestion>();
  const citations: Index = new Map();
  const sources: Index = new Map();
  for (const sample of samples) {
    const { id, questionId, question } = sample;
    const group: CitationQuestion = questions.get(questionId) ?? {
      id: questionId, question, ids: [],
      intent: intents.find(([pattern]) => pattern.test(question))?.[1] ?? '其他问题',
    };
    group.ids.push(id);
    questions.set(questionId, group);
    for (const link of sample.sources) {
      const source = canonical(link);
      if (source) record(sources, id, source);
    }
    for (const link of sample.citations) {
      const citation = canonical(link);
      if (citation) record(citations, id, citation);
    }
  }
  // Older samples retain just the cited URL. A matching search result can provide its title.
  for (const article of citations.values()) {
    const source = sources.get(article.url);
    if (source && !article.title) article.title = source.title;
    if (source && article.site === article.domain) article.site = source.site;
  }
  return { total: samples.length, questions: [...questions.values()],
    citations: ranked(citations), sources: ranked(sources) };
}
