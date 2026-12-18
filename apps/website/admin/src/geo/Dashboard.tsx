import { useState, type ReactNode } from 'react';
import { Button, Drawer, Empty, Pagination, Select, Skeleton, Tooltip } from 'antd';
import {
  ArrowRightOutlined, BarChartOutlined, BulbOutlined, CalendarOutlined,
  DownloadOutlined, InfoCircleOutlined, ReloadOutlined, StarOutlined, TrophyOutlined,
} from '@ant-design/icons';
import { labels, pct, useGeo, type Answer, type Overview, type Platform } from './data';
import { Links, PlatformIcon } from './Shared';
import { Trend } from './Trend';
import './dashboard.css';

const platformOptions = Object.entries(labels).map(([value, label]) => ({ value, label }));
const moods = [
  ['positive', '正面', '#12b886'], ['neutral', '中性', '#80b4ff'],
  ['negative', '负面', '#ff737d'], ['unknown', '未标注', '#cdd4e2'],
] as const;

function Title({ children, tip, icon }: { children: ReactNode; tip: string; icon?: ReactNode }) {
  return <div className="geo-title">
    <h2>{children}</h2>
    <Tooltip title={tip}><InfoCircleOutlined tabIndex={0} aria-label={tip} /></Tooltip>
    {icon && <span className="geo-icon">{icon}</span>}
  </div>;
}

function Answers({ query, total }: { query: string; total: number }) {
  const [page, setPage] = useState(1);
  const result = useGeo<Answer[]>('answers?' + query + '&page=' + page);
  if (!result) return <Skeleton active />;
  if ('error' in result) return <Empty description="原话读取失败，请关闭后重试" />;
  return <>
    <Pagination current={page} total={total} pageSize={10} showSizeChanger={false} onChange={setPage} size="small" />
    {result.data.map((item, i) => <div key={i} className="geo-answer">
      <small>{item.day} · {labels[item.platform]}</small>
      <h3>{item.question}</h3>
      <div className="answer-label">{item.mentioned
        ? ['提及本园', item.position ? '推荐第 ' + item.position + ' 位' : '无推荐位',
            moods.find(([key]) => key === item.sentiment)?.[1] ?? '未标注'].join(' · ')
        : '未提及本园'}</div>
      <div>{item.answer}</div>
      <Links links={item.sources} name="候选来源" />
      {item.citations.length > 0 && <strong>正文引用</strong>}
      {item.citations.map(url => /^https?:\/\//i.test(url) &&
        <a href={url} key={url} target="_blank" rel="noopener noreferrer">{url}</a>)}
    </div>)}
  </>;
}

function Sentiment({ data, total }: { data: Overview['sentiment']; total: number }) {
  let cursor = 0;
  const stops = moods.map(([key, , hex]) => {
    const start = cursor;
    cursor += total ? data[key] / total * 100 : 0;
    return hex + ' ' + start + '% ' + cursor + '%';
  });
  return <div className="sentiment">
    <div className="donut" style={{ background: total ? 'conic-gradient(' + stops.join(',') + ')' : '#edf1f8' }}>
      <div><strong>{total}</strong>提及回答</div>
    </div>
    <div className="mood-list">{moods.map(([key, label, hex]) =>
      (key !== 'unknown' || data[key] > 0) && <div key={key}>
        <b style={{ background: hex }} />{label}<span>{data[key]}</span>
        <strong>{total ? pct(data[key] / total * 100) : '—'}</strong>
      </div>)}</div>
  </div>;
}

function Panels({ data, query }: { data: Overview; query: string }) {
  const [open, show] = useState(false);
  const own = data.ranking.find(row => row.brand === data.brand)!;
  const citations = data.citations.reduce((n, item) => n + item.count, 0);
  const active = data.platforms.filter(p => p.total);
  const best = active.sort((a, b) => b.rate - a.rate)[0];
  return <>
    <div className="geo-meta">
      <strong>{data.brand}</strong>
      <span>{data.start} 至 {data.end}</span>
      <span>{data.questions} 个问题　·　{own.total} 条回答　·　{active.length} 个平台有数据</span>
    </div>
    <div className="insights">
      <BulbOutlined />
      <div><strong>{own.mentions ?
        `在 ${own.total} 条回答中，AI 有 ${own.mentions} 次提及${data.brand}` : '当前范围内，AI 尚未提及本园'}</strong>
        <div>{best && best.rate && active.length > 1 ?
          `${labels[best.platform]} 的提及率最高，达到 ${pct(best.rate)}。本园在 ${data.ranking.length} 个品牌中排名第 ${own.rank}。` :
          '按回答统计，每条回答中同一品牌只计一次。'}</div></div>
      <Button type="primary" onClick={() => show(true)}>看 AI 原话 <ArrowRightOutlined /></Button>
    </div>
    <div className="geo-grid">
      <div className="panel kpi">
        <Title tip="提及本园的回答数 ÷ 有效回答数" icon={<BarChartOutlined />}>提及率</Title>
        <strong>{pct(own.rate)}</strong>
        <div>提及 <em>{own.mentions}</em> / {own.total} 条回答</div>
      </div>
      <div className="panel kpi">
        <Title tip="按提及次数降序，并列时共享名次，零提及不排名" icon={<TrophyOutlined />}>竞争排名</Title>
        <strong>{own.rank ? '#' + own.rank : '—'}</strong>
        <div>共 <em>{data.ranking.length}</em> 个品牌参与对比</div>
      </div>
      <div className="panel kpi">
        <Title tip="明确给出推荐位的回答占全部有效回答的比例。前三、前五均包含首推。" icon={<StarOutlined />}>推荐率</Title>
        <strong>{pct(own.recommended)}</strong>
        <div className="placements">首推 {pct(own.first)}<span>前三 {pct(own.top3)}</span>前五 {pct(own.top5)}</div>
      </div>
      <div className="panel trends">
        <Title tip="按北京时间统计，缺少样本的日期留空。点击图例可隐藏品牌。">提及率趋势</Title>
        <Trend data={data} />
      </div>
      <div className="panel ranking">
        <Title tip="以同一组问题和回答为分母，按提及率排序">品牌排名</Title>
        <div className="scroll"><table><thead><tr><th>品牌</th><th>提及率 ↓</th><th>首推</th><th>前三</th></tr></thead>
          <tbody>{data.ranking.map(item => <tr key={item.brand} className={item.brand === data.brand ? 'own' : ''}>
            <td><span className="place" data-rank={item.rank}>{item.rank ?? '–'}</span>{item.brand}</td>
            <td>{pct(item.rate)}</td><td>{pct(item.first)}</td><td>{pct(item.top3)}</td>
          </tr>)}</tbody></table></div>
      </div>
      <div className="panel">
        <Title tip="按平台分别统计本园提及率，分数为提及次数 / 回答数">各平台表现</Title>
        {data.platforms.map(({ platform, total, mentions, rate }) => <div key={platform} className="platform">
          <PlatformIcon platform={platform} />
          <strong>{labels[platform]}</strong>
          <div className="bar"><div style={{ width: rate + '%' }} /></div>
          <small>{mentions}/{total}</small><strong>{total ? pct(rate) : '—'}</strong>
        </div>)}
      </div>
      <div className="panel">
        <Title tip="仅计算提及本园的回答，未提供情感的回答单独列出">情感概览</Title>
        <Sentiment data={data.sentiment} total={own.mentions} />
      </div>
      <div className="panel citations">
        <Title tip="所有回答中的引用链接，仅统计明确正文引用，候选来源单列">引用概览</Title>
        <div><em>{citations.toLocaleString()}</em> 个引用链接 · {data.sourceCount} 条候选来源</div>
        <div className="scroll">{!citations ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无引用" /> :
          data.citations.map(({ domain, count }) => <div key={domain} className="source">
            <span>{domain}</span><strong>{pct(count / citations * 100)}</strong><small>{count}</small>
          </div>)}</div>
      </div>
    </div>
    <div className="metric-note">仅统计完整且联网已验证的回答。品牌提及、推荐位和情感由规则识别，可查阅 AI 原话核对。</div>
    <Drawer title={'AI 原话 · ' + own.total + ' 条回答'} open={open} size={540} onClose={() => show(false)}>
      {open && <Answers query={query} total={own.total} />}
    </Drawer>
  </>;
}

function NoResults({ reset }: { reset?: () => void }) {
  return <div className="panel overview-empty">
    <svg width="184" height="116" viewBox="0 0 184 116" fill="none" aria-hidden="true">
      <rect x="31" y="22" width="114" height="79" rx="11" transform="rotate(-9 31 22)" fill="#e5eeff"/>
      <rect x="40" y="20" width="112" height="78" rx="10" stroke="#b0c7ff" strokeWidth="2" fill="#fff"/>
      <path d="M53 34h20M79 34h4" strokeWidth="5" strokeLinecap="round" stroke="#b0c7ff"/>
      <path d="M53 49h83M53 66h83M53 83h83" stroke="#d9e5ff" strokeDasharray="4 3"/>
      <path d="m55 76 21-15 15 6 21-19 16 5" stroke="#4774fc" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx="138" cy="76" r="19" fill="#f3f7ff" stroke="#7499ff" strokeWidth="4"/>
      <path d="m152 90 13 13" stroke="#4774fc" strokeWidth="7" strokeLinecap="round"/>
      <path d="M130 76h16M138 68v16" stroke="#99b3fd" strokeWidth="3" strokeLinecap="round"/>
    </svg>
    <h2>当前范围内暂无检测数据</h2>
    <div>{reset ? '请调整平台或时间范围，查看其他检测结果。' : '在 GEO管理中设置问题、选择平台并开始检测，获得有效回答后即可查看分析。'}</div>
    <div className="empty-actions">
      {reset && <Button onClick={reset}>重置筛选</Button>}
      <Button type="primary" href="/admin/geo">前往 GEO管理 <ArrowRightOutlined /></Button>
    </div>
  </div>;
}

export default function Dashboard() {
  const [days, period] = useState(30);
  const [platform, select] = useState<Platform | ''>('');
  const [attempt, refresh] = useState(0);
  const query = 'days=' + days + (platform ? '&platform=' + platform : '');
  const result = useGeo<Overview>('overview?' + query, attempt);
  const hasAnswers = result && 'data' in result && result.data.platforms.some(p => p.total > 0);
  const filtered = platform !== '' || days !== 30;
  return <>
    <div className="geo-toolbar">
      <h1>数据总览</h1>
      <Select aria-label="平台" value={platform} onChange={select} options={[{ value: '', label: '全部平台' }, ...platformOptions]} />
      <Select aria-label="时间范围" prefix={<CalendarOutlined />} value={days} onChange={period}
        options={[7, 30, 90].map(value => ({ value, label: '近 ' + value + ' 天' }))} />
      <Button aria-label="刷新" icon={<ReloadOutlined />} loading={!result} onClick={() => refresh(attempt + 1)} />
      <Button icon={<DownloadOutlined />} disabled={!hasAnswers} onClick={() => window.print()}>导出总览</Button>
    </div>
    {!result ? <Skeleton active paragraph={{ rows: 8 }} /> : 'error' in result ?
      <Empty description={result.error === 403 ? '当前无法访问园所数据' : '总览读取失败，请稍后重试'}>
        <Button onClick={() => refresh(attempt + 1)}>重新加载</Button>
      </Empty> : hasAnswers ? <Panels data={result.data} query={query} /> :
      <NoResults reset={filtered ? () => { select(''); period(30); } : undefined} />}
  </>;
}
