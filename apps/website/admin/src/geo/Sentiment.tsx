import { useState } from 'react';
import { Button, Drawer, Select, Tooltip } from 'antd';
import { ArrowRightOutlined, BulbOutlined, InfoCircleOutlined } from '@ant-design/icons';
import type { FactReport } from '../../../shared/facts';
import type { Mood } from '../../../shared/insights';
import type { SentimentReport } from '../../../shared/sentiment';
import { labels, pct } from './data';
import { moods, NoResults } from './Analysis';
import { PlatformIcon } from './Shared';
import { EvidenceList, InsightPage } from './Insights';
import { FactPanel } from './FactPanel';
import './dashboard.css';
import './sentiment.css';

const names = { positive: '正面推荐', neutral: '中立阐述', negative: '负面劝退', unknown: '未标注' };
const ratio = (n: number, total: number) => total ? pct(n * 100 / total) : '—';

function Title({ title, tip }: { title: string; tip: string }) {
  return <div className="geo-title">
    <h2>{title}</h2>
    <Tooltip title={tip}><InfoCircleOutlined tabIndex={0} aria-label={tip} /></Tooltip>
  </div>;
}

function Summary({ data }: { data: SentimentReport & { brand: string } }) {
  const { brand, total, mentions, counts } = data;
  const summary = !mentions ? '本期有效回答中没有提及本园。' :
    counts.unknown === mentions ? '提及本园的回答均未标注情感，可查阅原话。' :
    '本期提及本园的回答中，正面占 ' + ratio(counts.positive, mentions) + '，负面占 ' + ratio(counts.negative, mentions) + '。';
  return <div className="insights sentiment-summary">
    <BulbOutlined />
    <div><strong>{summary}</strong>{total} 条有效回答中，有 {mentions} 条提及{brand}。</div>
    <div className="sentiment-numbers">
      {moods.map(([key]) => <div key={key} data-mood={key}>
        {names[key]}<b>{ratio(counts[key], mentions)}</b>
      </div>)}
    </div>
  </div>;
}

function Distribution({ data }: { data: SentimentReport }) {
  const { counts, mentions, evidence, excerpts } = data;
  const [selected, select] = useState<Mood | 'all'>('all');
  const [open, show] = useState(false);
  const sample = excerpts.find(item => selected === 'all' || item.mood === selected);
  const size = selected === 'all' ? mentions : counts[selected];
  const scope = selected === 'all' ? '全部情感' : names[selected];
  let before = 0;
  const stops = moods.map(([key, , ink]) => {
    const start = before;
    before += mentions ? counts[key] * 100 / mentions : 0;
    return (selected === 'all' || selected === key ? ink : '#edf1f8') + ' ' + start + '% ' + before + '%';
  });
  return <section className="panel sentiment-share">
    <div className="sentiment-heading">
      <Title title="回答情感占比" tip="以提及本园的有效回答为分母。缺少明确线索或褒贬冲突的回答归入未标注。点击分类查看摘录和原话。" />
      <Select aria-label="情感分类" size="small" value={selected} onChange={select}
        options={[{ value: 'all', label: '全部情感' }, ...moods.map(([value]) => ({ value, label: names[value] }))]} />
    </div>
    <div className="sentiment-graph">
      <div className="donut" aria-hidden="true" style={{ background: mentions ? 'conic-gradient(' + stops.join(',') + ')' : '#edf1f8' }}>
        <div><strong>{size}</strong>{selected === 'all' ? '提及回答' : scope}</div>
      </div>
      <div className="sentiment-legend">
        {moods.map(([key, , ink]) => <button key={key} aria-pressed={selected === key}
          onClick={() => select(key === selected ? 'all' : key)}>
          <i style={{ background: ink }} />{names[key]}<span>{counts[key]} 条</span><b>{ratio(counts[key], mentions)}</b>
        </button>)}
      </div>
    </div>
    <div className="sentiment-excerpt" aria-live="polite">
      <div>
        <b>抽样摘录</b>
        <Button type="link" size="small" onClick={() => show(true)} disabled={!size}>
          {selected === 'all' ? '查看全部 AI 回答' : '查看该类 AI 回答'}<ArrowRightOutlined />
        </Button>
      </div>
      {sample ? <>
        <small><PlatformIcon platform={sample.platform} />{labels[sample.platform]} · {sample.day} · {names[sample.mood]}</small>
        <p>{sample.text}</p>
      </> : <p>{mentions ? '该情感分类暂无回答，可切换至其他分类。' : '暂无提及本园的回答。'}</p>}
    </div>
    <Drawer title={'AI 回答 · ' + scope + ' · ' + size + ' 条'} size={580} open={open} onClose={() => show(false)}>
      {open && <EvidenceList ids={selected === 'all' ? Object.values(evidence).flat() : evidence[selected]} />}
    </Drawer>
  </section>;
}

const lines = [
  { key: 'positive', label: '正面', color: '#0ba984' },
  { key: 'negative', label: '负面', color: '#f16870' },
] as const;

function Volume({ trend }: Pick<SentimentReport, 'trend'>) {
  const [index, inspect] = useState<number>();
  const last = trend.length - 1;
  const max = Math.max(0, ...trend.map(p => Math.max(p.positive, p.negative)));
  const step = Math.max(1, Math.ceil(max / 4));
  const steps = Math.max(1, Math.ceil(max / step));
  const x = (i: number) => last ? 100 * i / last : 50;
  const y = (count: number) => 100 * count / (steps * step);
  const ticks = Math.min(5, trend.length);
  const point = index === undefined ? undefined : trend[index];
  function inspectDay(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    inspect(Math.round(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * last));
  }
  return <section className="panel sentiment-volume">
    <div className="sentiment-heading">
      <Title title="正负面声量趋势" tip="按北京时间统计每日提及本园的正面和负面回答数。当天没有提及时留空。" />
      <small>{lines.map(l => <span key={l.key}><i style={{ background: l.color }} />{l.label}</span>)}（条）</small>
    </div>
    <div className="plot" role="group" aria-label="每日正负面回答数，用左右键查看" tabIndex={0}
      onPointerMove={inspectDay} onPointerDown={inspectDay} onPointerLeave={e => { if (e.pointerType !== 'touch') inspect(undefined); }}
      onBlur={() => inspect(undefined)}
      onKeyDown={e => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          inspect(index === undefined ? (e.key === 'ArrowLeft' ? last : 0) :
            Math.max(0, Math.min(last, index + (e.key === 'ArrowLeft' ? -1 : 1))));
        }
        if (e.key === 'Escape') inspect(undefined);
      }}>
      {Array.from({ length: steps + 1 }, (_, i) =>
        <div key={i} className="gridline" style={{ bottom: y(i * step) + '%' }}><span>{i * step}</span></div>)}
      {!max && <div className="sentiment-zero">
        {trend.some(p => p.total) ? '本期提及仅含中立或未标注的回答' : '本期没有提及本园的回答'}
      </div>}
      {Array.from({ length: ticks }, (_, t) => {
        const i = Math.round(t * last / Math.max(1, ticks - 1));
        return <small key={i} style={{ left: x(i) + '%' }}>{trend[i].day.slice(5)}</small>;
      })}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {lines.map(({ key, color }) => <path key={key} fill="none" vectorEffect="non-scaling-stroke"
          stroke={color} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round"
          d={trend.map((p, i) => !p.total ? '' :
            (trend[i - 1]?.total ? 'L' : 'M') + x(i) + ' ' + (100 - y(p[key]))).join(' ')} />)}
      </svg>
      {trend.map((p, i) => p.total > 0 && (trend.length <= 30 || i === index ||
        (!trend[i - 1]?.total && !trend[i + 1]?.total)) && lines.map(({ key, color }) =>
        <i key={p.day + key} style={{ left: x(i) + '%', bottom: y(p[key]) + '%', background: color }} />))}
      {index !== undefined && point && <div className="cursor" style={{ left: x(index) + '%' }}>
        <div className="plot-tip" role="status" style={x(index) > 50 ? { right: 10 } : { left: 10 }}>
          <strong>{point.day}</strong>
          {!point.total ? <div>暂无提及</div> : <><div>提及 {point.total} 条</div>
            <div>正面 {point.positive} 条 · 负面 {point.negative} 条</div></>}
        </div>
      </div>}
    </div>
  </section>;
}

function Cloud({ words }: Pick<SentimentReport, 'words'>) {
  const [side, choose] = useState<'positive' | 'negative'>(words.positive.length || !words.negative.length ? 'positive' : 'negative');
  const list = words[side];
  return <section className="panel sentiment-cloud">
    <div className="sentiment-heading">
      <Title title="情感词云" tip="仅提取与本园名称或别名出现在同一分句的评价词。字号越大，含有该词的回答越多。重复词在每条回答中只计一次。" />
      <div className="sentiment-switch">
        {lines.map(l => <button type="button" key={l.key} aria-pressed={side === l.key} data-mood={l.key}
          onClick={() => choose(l.key)}>{l.label}词云</button>)}
      </div>
    </div>
    <div className="sentiment-words" data-mood={side}>
      {list.length ? list.map(({ word, count }) =>
        <Tooltip key={word} title={count + ' 条回答提到「' + word + '」'}>
          <span tabIndex={0} aria-label={word + '，' + count + ' 条回答'}
            style={{ fontSize: 13 + Math.round((list.length > 10 ? 12 : 20) * count / list[0].count) }}>{word}</span>
        </Tooltip>) :
        <small>暂无可提取的{side === 'positive' ? '正面' : '负面'}评价词</small>}
    </div>
  </section>;
}

export default function Sentiment() {
  return <InsightPage<SentimentReport & { facts: FactReport }> title="情感分析" endpoint="sentiment">
    {(data, reset) => !data.total ? <NoResults reset={reset} /> :
      <div className="sentiment-report">
        <Summary data={data} />
        <div className="sentiment-grid">
          <Distribution data={data} />
          <Volume trend={data.trend} />
          <Cloud words={data.words} />
        </div>
        <FactPanel facts={data.facts} />
        <div className="metric-note">情感依据回答中与本园相关的措辞按规则识别。词云展示原文线索，请结合 AI 原话判断。</div>
      </div>}
  </InsightPage>;
}
