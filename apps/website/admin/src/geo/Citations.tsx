import { useMemo, useState, type ReactNode } from 'react';
import { Button, Drawer, Empty, Input, Pagination, Tabs, Tooltip } from 'antd';
import {
  ArrowDownOutlined, ArrowUpOutlined, DownOutlined, ExportOutlined, InfoCircleOutlined,
  RightOutlined, SearchOutlined, UnorderedListOutlined,
} from '@ant-design/icons';
import type { CitationArticle, CitationQuestion, CitationReport, CitationSet } from '../../../shared/citations';
import { pct } from './data';
import { NoResults } from './Analysis';
import { EvidenceList, InsightPage } from './Insights';
import './dashboard.css';
import './citations.css';

type Detail = { title: string; articles: CitationArticle[]; ids: string[]; showAnswers?: boolean };
type OpenDetail = (detail: Detail) => void;
type Medium = { domain: string; site: string; count: number; articles: CitationArticle[] };
type Question = CitationQuestion & { articles: CitationArticle[] };

function byDomain(articles: CitationArticle[]) {
  const map = new Map<string, Medium>();
  for (const article of articles) {
    const { domain, site } = article;
    const item: Medium = map.get(domain) ?? { domain, site, count: 0, articles: [] };
    if (item.site === domain) item.site = site;
    item.count += article.ids.length;
    item.articles.push(article);
    map.set(domain, item);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain));
}

// Index each article once, retaining only ids for the question being inspected.
function byQuestion(questions: CitationQuestion[], articles: CitationArticle[]) {
  const result: Question[] = questions.map(q => ({ ...q, articles: [] }));
  const lookup = new Map<string, Question>();
  for (const question of result) for (const id of question.ids) lookup.set(id, question);
  for (const article of articles) {
    const matches = new Map<Question, string[]>();
    for (const id of article.ids) {
      const q = lookup.get(id);
      if (!q) continue;
      const ids = matches.get(q) ?? [];
      ids.push(id);
      matches.set(q, ids);
    }
    for (const [q, ids] of matches) q.articles.push({ ...article, ids });
  }
  for (const q of result) q.articles.sort((a, b) => b.ids.length - a.ids.length);
  return result;
}

function siteTitle({ site, domain }: Medium) {
  return !domain || site === domain ? site : site + ' · ' + domain;
}

function forSite(site: Medium): Detail {
  return { title: siteTitle(site), articles: site.articles, ids: [...new Set(site.articles.flatMap(a => a.ids))] };
}

const colors = ['#dfeaff', '#def5ef', '#ffedd8', '#ece6ff', '#ffdee5', '#dbf3fc', '#e8f1d6', '#f6e3f4'];

// Bisect the longer axis (via CSS) at the closest split to half the weight.
function treemap(items: Medium[], total: number, open: OpenDetail, offset = 0): ReactNode {
  const weight = items.reduce((n, item) => n + item.count, 0);
  if (items.length === 1) {
    const site = items[0];
    const fraction = pct(site.count * 100 / total);
    const hint = siteTitle(site) + ' · ' + site.count + ' 次 · ' + fraction;
    return <div className="citation-node" style={{ flex: weight }}>
      <Tooltip title={hint}>
        <button className="citation-tile" style={{ background: colors[offset % colors.length] }}
          aria-label={hint} onClick={() => open(forSite(site))}>
          <strong>{site.site}</strong>
          <span>{site.count} 次 · {fraction}</span>
        </button>
      </Tooltip>
    </div>;
  }
  let left = items[0].count, cut = 1;
  while (cut < items.length - 1 && left * 2 + items[cut].count <= weight) left += items[cut++].count;
  return <div className="citation-node" style={{ flex: weight }}>
    <div className="citation-split">
      {treemap(items.slice(0, cut), total, open, offset)}
      {treemap(items.slice(cut), total, open, offset + cut)}
    </div>
  </div>;
}

function Sites({ set, open }: { set: CitationSet; open: OpenDetail }) {
  const [list, showList] = useState(false);
  const sites = useMemo(() => byDomain(set.articles), [set]);
  const visible = sites.slice(0, 12);
  if (sites.length > 12) {
    const rest = sites.slice(12);
    const articles = rest.flatMap(s => s.articles).sort((a, b) => b.ids.length - a.ids.length);
    visible.push({ domain: '', site: '其他 ' + rest.length + ' 家', articles,
      count: rest.reduce((n, item) => n + item.count, 0) });
  }
  return <>
    <div className="citation-line citation-guide">
      <span><b>{sites.length}</b> 个信源 · <b>{set.articles.length}</b> 篇文章
        {!list && '　面积表示出现频次，点击信源查看文章和 AI 回答。'}</span>
      <Button type="link" size="small" icon={<UnorderedListOutlined />} onClick={() => showList(!list)}>
        {list ? '查看矩形图' : '全部信源'}</Button>
    </div>
    {list ? <div className="citation-list">
      {sites.map(site => <button key={site.domain} onClick={() => open(forSite(site))}>
        <span>{site.site}{site.site !== site.domain && <small> · {site.domain}</small>}</span>
        <i><b style={{ width: site.count / set.total * 100 + '%' }} /></i>
        <span>{site.count} 次</span><strong>{pct(site.count / set.total * 100)}</strong><RightOutlined />
      </button>)}
    </div> : <div className="citation-tree">{treemap(visible, set.total, open)}</div>}
  </>;
}

function ArticleLink({ article }: { article: CitationArticle }) {
  return <a href={article.url} target="_blank" rel="noopener noreferrer" title={article.url}>
    {article.title || article.url} <ExportOutlined /></a>;
}

function TopArticles({ articles, sources }: { articles: CitationArticle[]; sources: boolean }) {
  const [asc, sort] = useState(false);
  const [page, go] = useState(1);
  const rows = asc ? [...articles].reverse() : articles;
  if (!rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={sources ? '暂无候选来源' : '暂无正文引用'} />;
  return <div className="citation-articles">
    <div className="citation-line">文章
      <Button type="text" size="small" onClick={() => { sort(!asc); go(1); }}>
        {sources ? '出现次数' : '引用次数'}{asc ? <ArrowUpOutlined /> : <ArrowDownOutlined />}
      </Button>
    </div>
    {rows.slice((page - 1) * 10, page * 10).map(article =>
      <div key={article.url} className="citation-article">
        <div><ArticleLink article={article} />
          <small>{article.site}{article.site !== article.domain && ' · ' + article.domain}</small></div>
        <strong>{article.ids.length}</strong>
      </div>)}
    <Pagination size="small" current={page} total={rows.length} pageSize={10} showSizeChanger={false}
      hideOnSinglePage onChange={go} />
  </div>;
}

function ArticleDrawer({ detail, close, sources }: { detail: Detail; close: () => void; sources: boolean }) {
  return <Drawer open title={<div className="citation-drawer-title">{detail.title}</div>} size={570} onClose={close}>
    <Tabs defaultActiveKey={detail.showAnswers || !detail.articles.length ? 'answers' : 'articles'} items={[
      { key: 'articles', label: (sources ? '候选文章' : '引用文章') + ' ' + detail.articles.length,
        children: <TopArticles articles={detail.articles} sources={sources} /> },
      { key: 'answers', label: 'AI 回答 ' + detail.ids.length, children: <EvidenceList ids={detail.ids} /> },
    ]} />
  </Drawer>;
}

function Intent({ label, rows, open }: { label: string; rows: Question[]; open: OpenDetail }) {
  const [expanded, toggle] = useState(true);
  const [page, go] = useState(1);
  const current = Math.min(page, Math.ceil(rows.length / 10));
  return <div className="citation-intent">
    <button className="citation-toggle" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
      {expanded ? <DownOutlined /> : <RightOutlined />}{label}<small>{rows.length} 个问题</small>
    </button>
    {expanded && <>
      {rows.slice((current - 1) * 10, current * 10).map(row => {
        const sites = byDomain(row.articles).slice(0, 3);
        const top = row.articles[0];
        const detail = { title: row.question, ids: row.ids, articles: row.articles };
        return <div key={row.id} className="citation-row">
          <button className="citation-question" onClick={() => open(detail)}>
            {row.question} <RightOutlined />
          </button>
          <div className="citation-media">
            {sites.length ? sites.map(site => <button key={site.domain} title={site.domain + ' · ' + site.count + ' 次'}
              onClick={() => open(forSite(site))}>{site.site}</button>) : '—'}
          </div>
          <div className="citation-top">{top ? <ArticleLink article={top} /> : '—'}</div>
          <Button type="link" size="small" onClick={() => open({ ...detail, showAnswers: true })}>
            {row.ids.length} 条回答</Button>
        </div>;
      })}
      <Pagination size="small" current={current} pageSize={10} total={rows.length} hideOnSinglePage
        showSizeChanger={false} onChange={go} />
    </>}
  </div>;
}

function Questions({ questions, set, sources, open }: {
  questions: CitationQuestion[]; set: CitationSet; sources: boolean; open: OpenDetail;
}) {
  const [search, change] = useState('');
  const rows = useMemo(() => byQuestion(questions, set.articles), [questions, set]);
  const term = search.trim().toLowerCase();
  const groups = new Map<string, Question[]>();
  for (const row of rows) {
    if (!row.question.toLowerCase().includes(term)) continue;
    const group = groups.get(row.intent) ?? [];
    group.push(row);
    groups.set(row.intent, group);
  }
  const tip = '根据问题关键词归纳意图。点击问题查看文章排行与 AI 原话，点击媒体只看该问题中对应的信源。';
  return <section className="panel citation-answers">
    <div className="citation-line">
      <div className="geo-title"><h2>AI 回答</h2>
        <Tooltip title={tip}><InfoCircleOutlined tabIndex={0} aria-label={tip} /></Tooltip>
      </div>
      <Input allowClear placeholder="搜索问题" aria-label="搜索问题" value={search}
        prefix={<SearchOutlined />} onChange={e => change(e.target.value)} />
    </div>
    <div className="citation-row citation-labels">
      <span>意图 / 问题</span><span>{sources ? '候选媒体' : '引用媒体'} Top 3</span>
      <span>{sources ? '高频候选文章' : '引用最多的文章'}</span><span>原话</span>
    </div>
    {[...groups].map(([label, questions]) => <Intent key={label} label={label} rows={questions} open={open} />)}
    {!groups.size && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的问题">
      <Button onClick={() => change('')}>清空搜索</Button>
    </Empty>}
  </section>;
}

function Report({ data }: { data: CitationReport }) {
  const [sources, select] = useState(!data.citations.total && !!data.sources.total);
  const [detail, open] = useState<Detail>();
  const set = sources ? data.sources : data.citations;
  const tip = '按网址域名汇总。同一条回答中，相同网址只计一次。同一篇文章在不同回答中出现会分别计次。';
  return <div className="citation-report">
    <section className="panel">
      <div className="citation-line">
        <div className="geo-title"><h2>信源分析</h2>
          <Tooltip title={tip}><InfoCircleOutlined tabIndex={0} aria-label={tip} /></Tooltip>
        </div>
        <div className="citation-kinds" role="group" aria-label="来源类型">
          <button aria-pressed={!sources} onClick={() => select(false)}>正文引用 <b>{data.citations.total}</b></button>
          <button aria-pressed={sources} onClick={() => select(true)}>候选来源 <b>{data.sources.total}</b></button>
        </div>
      </div>
      {sources && <div className="citation-note">
        {!data.citations.total && '当前范围内没有正文引用。'}候选来源来自平台的搜索结果，单独统计，不计入正文引用。
      </div>}
      {set.total ? <Sites set={set} open={open} /> :
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={sources ? '暂无候选来源' : '暂无正文引用'}>
          {!sources && data.sources.total > 0 && <Button onClick={() => select(true)}>查看候选来源</Button>}
        </Empty>}
    </section>
    <Questions questions={data.questions} set={set} sources={sources} open={open} />
    {detail && <ArticleDrawer detail={detail} sources={sources} close={() => open(undefined)} />}
  </div>;
}

export default function Citations() {
  return <InsightPage<CitationReport> title="引用分析" endpoint="citations">
    {(data, reset) => data.total ? <>
      <div className="geo-meta">
        <strong>{data.brand}</strong>
        <span>{data.start} 至 {data.end}</span>
        <span>{data.questions.length} 个问题　·　{data.total} 条有效回答</span>
      </div>
      <Report data={data} />
    </> : <NoResults reset={reset} />}
  </InsightPage>;
}
