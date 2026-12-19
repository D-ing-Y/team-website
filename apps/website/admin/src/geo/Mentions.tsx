import { useState } from 'react';
import { Button, Drawer, Empty, Segmented, Select, Skeleton, Tooltip } from 'antd';
import {
  CalendarOutlined, DownloadOutlined, InfoCircleOutlined, ReloadOutlined, RightOutlined,
} from '@ant-design/icons';
import { labels, pct, platforms, useGeo, type Platform } from './data';
import { exportQuestions, frequency, types, type Period, type PlatformRate, type Question, type Report } from './mentionData';
import { Answers, NoResults } from './Analysis';
import { PlatformPicker } from './PlatformPicker';
import { PlatformIcon } from './Shared';
import { Trend } from './Trend';
import './dashboard.css';
import './mentions.css';

function Tip({ text }: { text: string }) {
  return <Tooltip title={text}><InfoCircleOutlined tabIndex={0} aria-label={text} /></Tooltip>;
}

const frequencyTip = '同一问法中，超过半数有效回答提及本园为常提到；有提及且不超过半数为偶尔提到；零提及为没提到。';
const periods: { value: Period; label: string }[] = [{ value: 'day', label: '按日' }, { value: 'week', label: '按周' }, { value: 'month', label: '按月' }];

function Summary({ data, counts }: { data: Report; counts: number[] }) {
  const { summary, rows } = data;
  return <section className="panel mention-summary">
    <div className="mention-caption">
      <strong>{data.brand}</strong>
      <span>{data.start} 至 {data.end}，AI 在回答 {rows.length} 个问法时，有 <em>{pct(summary.rate)}</em> 的回答提到了本园。</span>
    </div>
    <div className="mention-stats">
      <div>
        <div>提及率 <Tip text="提及本园名称或别名的回答数 ÷ 有效回答数，每条回答至多计一次。" /></div>
        <strong>{pct(summary.rate)}</strong>
        <div>{summary.total} 条回答中提及 <em>{summary.mentions}</em> 次</div>
      </div>
      <div>
        <div>问法分布 <Tip text={frequencyTip} /></div>
        <div className="mention-distribution" aria-hidden="true">
          {counts.map((count, i) => <span key={i} data-level={types[i]} style={{ flex: count }} />)}
        </div>
        <div className="mention-key">{types.map((type, i) => <span key={type}>
          <i data-level={type} />{type} <b>{counts[i]}</b>
        </span>)}</div>
      </div>
      <div>
        <div>推荐位 <Tip text="分母为有效回答数。前三和前五都包含首推。" /></div>
        <div className="mention-positions">{[summary.first, summary.top3, summary.top5].map((rate, i) =>
          <div key={i}><strong>{pct(rate)}</strong>{['首推', '前三', '前五'][i]}</div>)}</div>
      </div>
    </div>
  </section>;
}

function Comparison({ rows, change }: { rows: PlatformRate[]; change: (p: Platform[]) => void }) {
  const single = rows.length === 1;
  return <section className="panel mention-comparison">
    <div className="mention-heading">
      <h2>各平台</h2>
      {rows.length === platforms.length ? <small>点击平台单独查看</small> :
        <Button type="link" size="small" onClick={() => change(platforms)}>查看全部平台</Button>}
    </div>
    <div className="mention-platform"><span>平台</span><span>提及 / 回答</span><span>提及率</span><span>前三</span></div>
    {rows.map(p => <button key={p.platform} className="mention-platform" type="button"
      aria-label={(single ? '恢复全部平台' : '只看' + labels[p.platform])}
      onClick={() => change(single ? platforms : [p.platform])}>
      <span><PlatformIcon platform={p.platform} />{labels[p.platform]}</span>
      <span><span className="mention-meter"><i style={{ width: p.rate + '%' }} /></span>{p.mentions}/{p.total}</span>
      <b>{p.total ? pct(p.rate) : '—'}</b><span>{p.total ? pct(p.top3) : '—'}</span>
    </button>)}
  </section>;
}

function Details({ data, days, counts }: { data: Report; days: number; counts: number[] }) {
  const [tab, select] = useState('全部');
  const [detail, open] = useState<{ query: string; total: number; title: string }>();
  const questions = new Map(data.options.map(o => [o.id, o.question]));
  const rows = data.rows.filter(row => tab === '全部' || frequency(row) === tab);
  function show(id: string, total: number, platform?: Platform) {
    const selected = platform ?? data.platforms.map(p => p.platform).join(',');
    open({ query: 'days=' + days + '&platforms=' + selected + '&questionId=' + id, total,
      title: 'AI 原话 · ' + (platform ? labels[platform] + ' · ' : '') + total + ' 条回答' });
  }
  return <section className="panel mention-details">
    <div className="mention-heading">
      <div role="group" aria-label="按提及频率筛选" className="mention-tabs">
        {['全部', ...types].map((name, i) => <button key={name} aria-pressed={tab === name}
          onClick={() => select(name)}>{name} <span>{i ? counts[i - 1] : data.rows.length}</span></button>)}
      </div>
      <Button size="small" icon={<DownloadOutlined />} disabled={!rows.length}
        onClick={() => exportQuestions(data, rows, questions)}>导出 CSV</Button>
    </div>
    <div className="mention-hint">
      <span>点击问法查看 AI 原话，悬停圆点查看提及次数。</span>
      <div className="mention-key">{types.map((t, i) => <span key={t}>
        <i data-level={t} />{i === 0 ? '过半提到' : t}</span>)}<span>— 无样本</span></div>
    </div>
    {!rows.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="此分类下暂无问法" /> :
      <table>
        <thead><tr><th>问法</th><th>结论</th><th>提及率</th>
          {data.platforms.map(({ platform }) => <th key={platform} aria-label={labels[platform]}>
            <Tooltip title={labels[platform]}><span><PlatformIcon platform={platform} /></span></Tooltip>
          </th>)}
          <th>AI 更常推荐 <Tip text="按出现明确推荐位的回答数统计本园及已配置竞品，次数最多的品牌并列展示。" /></th>
        </tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} onClick={() => show(row.id, row.total)}>
          <td><button className="mention-question" onClick={e => {
            e.stopPropagation(); show(row.id, row.total);
          }}>{questions.get(row.id)} <RightOutlined /></button></td>
          <td><span className="mention-level"><i data-level={frequency(row)} />{frequency(row)}</span></td>
          <td><b>{pct(row.rate)}</b> <small>{row.mentions}/{row.total}</small></td>
          {row.platforms.map(p => {
            const info = labels[p.platform] + (p.total ? ' · 提及 ' + p.mentions + ' / ' + p.total + ' 条回答 · ' + pct(p.rate) : ' · 无样本');
            return <td key={p.platform} className="mention-cell">
              <Tooltip title={info}>
                {p.total ? <button aria-label={info} onClick={e => {
                  e.stopPropagation(); show(row.id, p.total, p.platform);
                }}><PlatformIcon platform={p.platform} /><i data-level={frequency(p)} /></button> :
                  <span aria-label={info}><PlatformIcon platform={p.platform} />—</span>}
              </Tooltip>
            </td>;
          })}
          <td><span className="mention-leaders">{row.leaders.length ?
            <>{row.leaders.join('、')} <small>{row.leaders.length > 1 && '各'}{row.leaderCount} 次</small></> : '—'}</span></td>
        </tr>)}</tbody>
      </table>}
    <Drawer open={!!detail} title={detail?.title} onClose={() => open(undefined)} size={540}>
      {detail && <Answers key={detail.query} query={detail.query} total={detail.total} />}
    </Drawer>
  </section>;
}

export default function Mentions() {
  const [days, setDays] = useState(30);
  const [selected, select] = useState(platforms);
  const [question, choose] = useState<Question>();
  const [period, setPeriod] = useState<Period>('day');
  const [attempt, refresh] = useState(0);
  const query = 'days=' + days + '&platforms=' + selected.join(',') + (question ? '&questionId=' + question.id : '');
  const result = useGeo<Report>('mentions?' + query, attempt);
  const data = result && 'data' in result ? result.data : undefined;
  const options = data?.options ?? [];
  const choices = question && !options.some(o => o.id === question.id) ? [question, ...options] : options;
  const filtered = selected.length !== platforms.length || days !== 30 || !!question;
  const counts = types.map(type => data?.rows.filter(r => frequency(r) === type).length ?? 0);
  function reset() { setDays(30); select(platforms); choose(undefined); setPeriod('day'); }

  return <div className="mentions">
    <div className="mention-toolbar">
      <h1>提及率</h1>
      <PlatformPicker selected={selected} change={select} />
      <Select aria-label="时间范围" prefix={<CalendarOutlined />} value={days}
        onChange={setDays}
        options={[7, 30, 90].map(value => ({ value, label: '近 ' + value + ' 天' }))} />
      <Select className="mention-search" aria-label="问法" placeholder="全部问法" allowClear
        showSearch={{ optionFilterProp: 'label' }} value={question?.id} loading={!result}
        options={choices.map(o => ({ label: o.question, value: o.id }))}
        onChange={id => choose(choices.find(o => o.id === id))} />
      <Button aria-label="刷新" icon={<ReloadOutlined />} loading={!result} onClick={() => refresh(n => n + 1)} />
    </div>
    {!result ? <Skeleton active paragraph={{ rows: 9 }} /> : !data ?
      <Empty description="提及率读取失败，请稍后重试">
        <Button onClick={() => refresh(n => n + 1)}>重新加载</Button>
      </Empty> : !data.summary.total ? <NoResults reset={filtered ? reset : undefined} /> : <>
        <Summary data={data} counts={counts} />
        <div className="mention-charts">
          <section className="panel">
            <div className="mention-heading"><h2>提及率变化</h2>
              <Segmented<Period> size="small" options={periods} value={period} onChange={setPeriod} />
            </div>
            <Trend key={period} label="提及率变化" data={{ brand: data.brand, ranking: [{ brand: data.brand }],
              trend: data.trends[period].map(p => ({ ...p, rates: [p.rate] })) }} />
          </section>
          <Comparison rows={data.platforms} change={select} />
        </div>
        <Details data={data} days={days} counts={counts} />
        <div className="metric-note">仅统计完整且联网已验证的回答。相同问法合并展示，每条有效回答独立计数。品牌和推荐位由规则识别，可查看原话核对。</div>
      </>}
  </div>;
}
