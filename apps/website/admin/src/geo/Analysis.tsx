import { useState } from 'react';
import { Button, Empty, Pagination, Skeleton } from 'antd';
import { ArrowRightOutlined } from '@ant-design/icons';
import { labels, useGeo, type Answer } from './data';
import { Links } from './Shared';

export const moods = [
  ['positive', '正面', '#12b886'], ['neutral', '中性', '#80b4ff'],
  ['negative', '负面', '#ff737d'], ['unknown', '未标注', '#cdd4e2'],
] as const;

export function Answers({ query, total }: { query: string; total: number }) {
  const [page, setPage] = useState(1);
  const result = useGeo<Answer[]>('answers?' + query + '&page=' + page);
  return <>
    <Pagination current={page} total={total} pageSize={10} showSizeChanger={false} onChange={setPage} size="small" />
    {!result ? <Skeleton active /> : 'error' in result ? <Empty description="原话读取失败，请关闭后重试" /> :
      <AnswerList answers={result.data} />}
  </>;
}

export function AnswerList({ answers }: { answers: Answer[] }) {
  return answers.map((item, i) => <div key={i} className="geo-answer">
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
    </div>);
}

export function NoResults({ reset }: { reset?: () => void }) {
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
