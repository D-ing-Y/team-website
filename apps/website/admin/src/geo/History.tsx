import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Progress, Skeleton, Tag } from 'antd';
import { HistoryOutlined, ReloadOutlined } from '@ant-design/icons';
import { call, formattedTime, labels, useGeo, type Detail, type Run } from './data';
import { Links, PlatformIcon } from './Shared';

const active = (run: Run) => run.status === 'running';
const valid = (item: Detail['results'][number]) =>
  item.answer_status === 'completed' && item.search_status === 'verified' && !!item.answer.trim();

export function useHistory() {
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [list, setList] = useState<Run[]>();
  const [live, setLive] = useState<Detail>();
  const [failed, setFailed] = useState(false);
  const [completed, complete] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const get = <T,>(path: string) => call<T>(path, 'GET', undefined, controller.signal);
    let timer: ReturnType<typeof setTimeout>;
    // Only the active detail changes during polling. Refresh the list on
    // entry, pagination and completion instead of fetching 20 rows every tick.
    async function load(id?: string) {
      try {
        let rows: Run[] | undefined;
        if (!id) {
          const recent = await get<Run[]>('runs?page=1');
          rows = page === 1 ? recent : await get<Run[]>('runs?page=' + page);
          id = recent.find(active)?.id;
        }
        const detail = id ? await get<Detail>('runs/' + id) : undefined;
        if (controller.signal.aborted) return;
        setFailed(false);
        if (detail && !active(detail)) {
          complete(n => n + 1);
          return void load();
        }
        setLive(detail);
        setList(previous => (rows ?? previous)?.map(row => detail && row.id === id ? detail : row));
        if (detail) timer = setTimeout(() => void load(id), 3000);
      } catch {
        if (controller.signal.aborted) return;
        setFailed(true);
        timer = setTimeout(load, 5000);
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [page, revision]);

  function showPage(next: number) {
    setPage(next);
    setList(undefined);
    refresh(n => n + 1);
  }
  return { list, page, showPage, live, running: !!live, checking: !list || failed,
    failed, completed, latest: () => showPage(1) };
}

function RunState({ run }: { run: Run }) {
  return active(run) ? <Tag color="blue">检测中</Tag> : <Tag>已结束</Tag>;
}

function ProgressSummary({ run }: { run: Detail }) {
  return <>
    <div className="progress-title">
      <strong>{formattedTime(run.createdAt)}</strong>
      <RunState run={run} />
      <span>完成 {run.finished} / {run.total} · 有效 {run.results.filter(valid).length} 次</span>
    </div>
    <Progress percent={Math.round(run.finished * 100 / run.total)} showInfo={false}
      status={active(run) ? 'active' : 'normal'} />
    <div className="progress-list">
      {run.platforms.map(p => {
        const done = run.results.filter(r => r.platform === p).length;
        return <span key={p}><PlatformIcon platform={p} />{labels[p]}
          <b>{done} / {run.questions.length}</b>
        </span>;
      })}
    </div>
  </>;
}

function Answers({ run }: { run: Detail }) {
  return <>
    <ProgressSummary run={run} />
    {run.questions.map((q, i) => <div className="geo-answer" key={i}>
      <h3>{i + 1}. {q}</h3>
      {run.platforms.map(platform => {
        const item = run.results.find(v => v.platform === platform && v.question_index === i);
        const accepted = item && valid(item);
        const caption = accepted ? '联网已验证' : !item && active(run) ? '等待回答' : '无有效回答';
        return <div className="platform-result" key={platform}>
          <div><PlatformIcon platform={platform} /><strong>{labels[platform]}</strong>
            <Tag color={accepted ? 'green' : 'default'}>{caption}</Tag>
          </div>
          {accepted && <>
            <div>{item.answer}</div>
            <Links name="正文引用" links={item.citations} />
            <Links name="候选来源" links={item.sources} />
          </>}
        </div>;
      })}
    </div>)}
  </>;
}

function PastAnswers({ id }: { id: string }) {
  const result = useGeo<Detail>('runs/' + id);
  return !result ? <Skeleton active /> : 'error' in result ?
    <Alert type="warning" title="无法读取详情，请关闭后重试。" /> : <Answers run={result.data} />;
}

export function History({ history }: { history: ReturnType<typeof useHistory> }) {
  const { list, page, live, failed, showPage } = history;
  const [selected, view] = useState<string>();
  return <>
    {live && <div className="panel progress-panel">
      <div className="edit-heading">
        <h2>检测进度</h2>
        <Button type="link" onClick={() => view(live.id)}>查看详情</Button>
      </div>
      <ProgressSummary run={live} />
      <div className="form-note">检测可能需要 5–10 分钟。关闭页面后仍会继续，可随时在历史记录中查看。</div>
    </div>}
    <div className="panel history">
      <div className="edit-heading">
        <h2>历史记录</h2>
        <span>北京时间</span>
        <Button size="small" type="link" icon={<ReloadOutlined />} onClick={() => showPage(page)}>刷新</Button>
      </div>
      {failed && <Alert type="warning" showIcon title="历史记录读取失败，正在重试查询。" />}
      {!list ? !failed && <Skeleton active paragraph={{ rows: 2 }} /> : list.length ?
        <div className="history-rows">
          {list.map(run => <div className="history-entry" key={run.id}>
            <div>
              <time>{formattedTime(run.createdAt)}</time>
              <span className="history-question">{run.questions[0]}</span>
            </div>
            <div className="history-platforms">
              {run.platforms.map(p => <span key={p} aria-label={labels[p]} title={labels[p]}><PlatformIcon platform={p} /></span>)}
              <span>{run.questions.length} 题</span>
            </div>
            <span>{run.finished} / {run.total}</span>
            <RunState run={run} />
            <Button type="link" size="small" onClick={() => view(run.id)}>详情</Button>
          </div>)}
        </div> :
        <div className="history-empty">
          <HistoryOutlined />
          {page === 1 ? '还没有检测记录。开始检测后，可在这里查看进度和回答。' : '没有更早的记录了。'}
        </div>}
      {(page > 1 || list?.length === 20) && <div className="history-pages">
        <Button size="small" disabled={page === 1} onClick={() => showPage(page - 1)}>上一页</Button>
        第 {page} 页
        <Button size="small" disabled={list?.length !== 20} onClick={() => showPage(page + 1)}>下一页</Button>
      </div>}
    </div>
    <Drawer open={!!selected} title="检测详情" size={650} onClose={() => view(undefined)}>
      {selected && (live?.id === selected ? <Answers run={live} /> : <PastAnswers key={selected} id={selected} />)}
    </Drawer>
  </>;
}
