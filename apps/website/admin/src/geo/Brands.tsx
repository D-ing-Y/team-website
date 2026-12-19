import { useState } from 'react';
import { Button, Empty, Select, Skeleton, Tooltip } from 'antd';
import { CalendarOutlined, CheckOutlined, InfoCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { labels, pct, platforms, useGeo, type Metrics, type Platform } from './data';
import { NoResults } from './Analysis';
import { BrandMonitor, type Profile } from './BrandMonitor';
import { PlatformPicker } from './PlatformPicker';
import { PlatformIcon } from './Shared';
import { Trend } from './Trend';
import './dashboard.css';
import './brands.css';

type Comparison = {
  brand: string; version: number; profiles: Profile[]; start: string; end: string; total: number;
  ranking: (Metrics & { brand: string; platforms: (Metrics & { platform: Platform })[] })[];
  trend: { day: string; total: number; rates: (number | null)[] }[];
};

const limit = 5;
const palette = ['#315ff5', '#079c76', '#ee8b17', '#9660e7', '#df5181'];
const ink = (index: number) => palette[index] ?? 'hsl(' + index * 137.5 % 360 + ' 68% 43%)';

function Heading({ text, hint }: { text: string; hint: string }) {
  return <div className="geo-title">
    <h2>{text}</h2>
    <Tooltip title={hint}><InfoCircleOutlined tabIndex={0} aria-label={hint} /></Tooltip>
  </div>;
}

function Matrix({ data }: { data: Comparison }) {
  const columns = data.ranking[0].platforms;
  return <section className="panel brand-analysis">
    <div className="brand-heading">
      <Heading text="平台分析" hint="提及名称或任一别名均计入提及率，每条有效回答对同一品牌只计一次。推荐位按所选平台的全部有效回答合计，前三和前五包含首推。" />
      <small>{data.start} 至 {data.end} · {data.ranking.length} 个品牌 · <span>{data.total} 条有效回答</span></small>
    </div>
    <div className="brand-scroll" tabIndex={0} role="region" aria-label="各平台品牌对比">
      <table aria-label="品牌提及率和推荐位">
        <thead>
          <tr>
            <th scope="col" rowSpan={2}>品牌</th>
            <th scope="colgroup" colSpan={columns.length}>提及率 · 按平台</th>
            <th scope="colgroup" className="brand-split" colSpan={3}>推荐位 · 所选平台合计</th>
          </tr>
          <tr>
            {columns.map(p => <th key={p.platform} scope="col">
              <PlatformIcon platform={p.platform} />{labels[p.platform]}
            </th>)}
            <th scope="col" className="brand-split">首推</th><th scope="col">前三</th><th scope="col">前五</th>
          </tr>
        </thead>
        <tbody>{data.ranking.map((row, i) =>
          <tr key={row.brand} className={row.brand === data.brand ? 'brand-own' : undefined}>
            <th scope="row">
              <span className="brand-identity">
                <b aria-hidden="true" style={{ background: ink(i) }}>{Array.from(row.brand)[0]}</b>
                <Tooltip title={[row.brand, ...data.profiles[i].aliases].join(' · ')}>
                  <span tabIndex={0}>{row.brand}</span>
                </Tooltip>
              </span>
            </th>
            {row.platforms.map(p => <td key={p.platform}>
              <Tooltip title={labels[p.platform] + (p.total ? ' · ' + p.total + ' 条回答中提及 ' + p.mentions + ' 次' : ' · 暂无有效回答')}>
                <span tabIndex={0} className={p.total ? 'brand-rate' : 'brand-missing'}>{p.total ? pct(p.rate) : '—'}</span>
              </Tooltip>
            </td>)}
            <td className="brand-split">{pct(row.first)}</td><td>{pct(row.top3)}</td><td>{pct(row.top5)}</td>
          </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

export default function Brands() {
  const [days, setDays] = useState(30);
  const [selected, select] = useState(platforms);
  const [choice, choose] = useState<string[]>();
  const [attempt, refresh] = useState(0);
  const result = useGeo<Comparison>('brands?days=' + days + '&platforms=' + selected.join(','), attempt);
  const data = result && 'data' in result ? result.data : undefined;
  const names = data?.ranking.map(row => row.brand) ?? [];
  const retained = choice?.filter(name => names.includes(name));
  const active = retained?.length ? retained : names.slice(0, limit);
  const filtered = days !== 30 || selected.length !== platforms.length;
  function reset() { setDays(30); select(platforms); choose(undefined); }
  const colorFor = (name: string) => ink(names.indexOf(name));

  return <div className="brand-comparison">
    <div className="geo-toolbar">
      <h1>品牌对比</h1>
      <PlatformPicker selected={selected} change={select} />
      <Select aria-label="时间范围" prefix={<CalendarOutlined />} value={days} onChange={setDays}
        options={[7, 30, 90].map(value => ({ value, label: '近 ' + value + ' 天' }))} />
      <Button aria-label="刷新" icon={<ReloadOutlined />} loading={!result} onClick={() => refresh(n => n + 1)} />
    </div>
    {!result ? <Skeleton active paragraph={{ rows: 10 }} /> : !data ?
      <Empty description="品牌对比读取失败，请稍后重试"><Button onClick={() => refresh(n => n + 1)}>重新加载</Button></Empty> :
      <>
        <BrandMonitor profiles={data.profiles} version={data.version}
          reload={() => { choose(undefined); refresh(n => n + 1); }} />
        {!data.total ? <NoResults reset={filtered ? reset : undefined} /> : <>
          <Matrix data={data} />
          <section className="panel brand-lines">
            <div className="brand-heading">
              <Heading text="提及率趋势曲线图" hint="按北京时间逐日统计，每日提及率等于该品牌被提及的回答数除以当天所选平台的有效回答总数。" />
              <small>最多选择 {limit} 个品牌　·　{active.length === limit && names.length > limit ? '取消一个品牌后可换选' : '已选 ' + active.length + ' 个'}</small>
            </div>
            <div className="brand-switch" role="group" aria-label="选择趋势品牌">
              {names.map(name => {
                const shown = active.includes(name);
                const locked = shown ? active.length === 1 : active.length === limit;
                return <button key={name} type="button" aria-pressed={shown} disabled={locked}
                  title={locked ? (shown ? '至少保留一个品牌' : '最多选择五个品牌') : name}
                  style={{ color: colorFor(name) }}
                  onClick={() => choose(shown ? active.filter(n => n !== name) : [...active, name])}>
                  <b>{shown && <CheckOutlined />}</b><span>{name}</span>
                </button>;
              })}
            </div>
            <Trend data={data} label="品牌每日提及率" comparison={{ selected: active, colorFor }} />
          </section>
          <div className="metric-note">仅统计完整且联网已验证的回答。横线或折线断开表示无样本，0% 表示有回答但未提及品牌。</div>
        </>}
      </>}
  </div>;
}
