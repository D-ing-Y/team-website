import { useState, type ReactNode } from 'react';
import { Button, Empty, Pagination, Select, Skeleton } from 'antd';
import { CalendarOutlined, ReloadOutlined } from '@ant-design/icons';
import { AnswerList } from './Analysis';
import { platforms, useGeo, type Answer } from './data';
import { PlatformPicker } from './PlatformPicker';
import './dashboard.css';
import './insights.css';

type Question = { id: string; question: string };
type Period = { brand: string; start: string; end: string; options?: Question[] };
type Props<T> = {
  title: string;
  endpoint: 'sentiment' | 'citations';
  children: (data: T & Period, reset?: () => void) => ReactNode;
};

export function InsightPage<T>({ title, endpoint, children }: Props<T>) {
  const [days, period] = useState(30);
  const [selected, select] = useState(platforms);
  const [question, choose] = useState<Question>();
  const [attempt, retry] = useState(0);
  const path = endpoint + '?days=' + days + '&platforms=' + selected.join(',')
    + (question ? '&questionId=' + question.id : '');
  const result = useGeo<T & Period>(path, attempt);
  const data = result && 'data' in result ? result.data : undefined;
  const options = data?.options ?? [];
  const choices = question && !options.some(o => o.id === question.id) ? [question, ...options] : options;
  const filtered = selected.length !== platforms.length || days !== 30 || !!question;
  function reset() { period(30); select(platforms); choose(undefined); }
  function refresh() { retry(n => n + 1); }

  return <div className="analysis-page">
    <div className="analysis-toolbar">
      <h1>{title}</h1>
      <PlatformPicker selected={selected} change={select} />
      <Select aria-label="时间范围" className="analysis-days" prefix={<CalendarOutlined />} value={days}
        onChange={period} options={[7, 30, 90].map(value => ({ value, label: '近 ' + value + ' 天' }))} />
      {endpoint === 'sentiment' && <Select aria-label="问法" className="analysis-question" placeholder="全部问法"
        allowClear showSearch={{ optionFilterProp: 'label' }} loading={!result} value={question?.id}
        options={choices.map(q => ({ value: q.id, label: q.question }))} onChange={id => choose(choices.find(q => q.id === id))} />}
      <Button aria-label="刷新" loading={!result} icon={<ReloadOutlined />} onClick={refresh} />
    </div>
    {!result ? <Skeleton active paragraph={{ rows: 8 }} /> : !data ?
      <Empty description={title + '读取失败，请稍后重试'}><Button onClick={refresh}>重新加载</Button></Empty>
      : children(data, filtered ? reset : undefined)}
  </div>;
}

export function EvidenceList({ ids }: { ids: string[] }) {
  return ids.length ? <EvidencePages key={ids.join(',')} ids={ids} /> : <Empty description="暂无对应回答" />;
}

function EvidencePages({ ids }: { ids: string[] }) {
  const [page, show] = useState(1);
  const subset = ids.slice((page - 1) * 10, page * 10);
  const result = useGeo<Answer[]>('evidence?ids=' + encodeURIComponent(subset.join(',')));
  return <>
    <Pagination size="small" total={ids.length} pageSize={10} current={page} showSizeChanger={false}
      showTotal={n => '共 ' + n + ' 条'} onChange={show} />
    {!result ? <Skeleton active /> : 'error' in result ? <Empty description="原话读取失败，请重试" />
      : !result.data.length ? <Empty description="原话已不在当前统计范围内" /> : <AnswerList answers={result.data} />}
  </>;
}
