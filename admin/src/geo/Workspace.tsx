import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Drawer, Input, Modal, Popconfirm, Progress, Tag } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { call, labels, type Platform, type Run, type Detail, type Link } from './data';
import { WebLogin } from './WebLogin';

const platforms = Object.keys(labels) as Platform[];
const stateLabel: Record<string, string> = {
  idle: '未登录', login: '需登录', ready: '已就绪', loading: '检查中', busy: '使用中',
  offline: '离线', missing: '未配置',
};
const statuses = { submitting: '提交中', running: '进行中', completed: '已结束',
  uncertain: '待核实', rejected: '未受理', interrupted: '同步中断' };
const active = (r?: Run) => r?.status === 'running' || r?.status === 'submitting';
const progress = (r: Run) => r.finished + ' / ' + r.total;
const date = (r: Run) => new Date(r.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });

export function Links({ name, links }: { name: string; links: Link[] }) {
  if (!links.length) return null;
  return <details><summary>{name} · {links.length}</summary>
    {links.map(link => /^https?:\/\//i.test(link.url) &&
      <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.title || link.url} · {link.site}</a>)}
  </details>;
}

function Results({ run }: { run: Detail }) {
  return <div>
    <div className="qa-row"><strong>{date(run)}</strong><Tag>{statuses[run.status]}　{progress(run)}</Tag></div>
    <Progress percent={Math.round(run.finished * 100 / run.total)} showInfo={false} />
    {run.issue && <Alert type="warning" title={run.issue} />}
    {run.paused.length > 0 && <Alert type="warning"
      title={run.paused.map(p => labels[p]).join('、') + ' 等待登录。请在上方恢复连接，系统将继续未发送的问题。'} />}
    {run.questions.map((question, i) => <div key={i} className="geo-answer">
      <h3>{i + 1}. {question}</h3>
      {run.platforms.map(p => {
        const item = run.results.find(r => r.platform === p && r.question_index === i);
        const valid = item?.answer_status === 'completed' && item.search_status === 'verified' && item.answer.trim();
        return <div key={p} className="qa-result">
          <strong>{labels[p]}　</strong>
          {!item ? (active(run) ? '等待回答' : '无结果') : <>
            <Tag color={valid ? 'green' : 'orange'}>{valid ? '联网已验证' :
              ({ partial: '回答中断', failed: '请求失败', needs_login: '需重新登录',
                completed: item.search_status === 'failed' ? '搜索失败' : '未验证联网' })[item.answer_status]}</Tag>
            {item.error && <small>{item.error}</small>}
            <div>{item.answer}</div>
            <Links name="正文引用" links={item.citations} /><Links name="候选来源" links={item.sources} />
          </>}
        </div>;
      })}
    </div>)}
  </div>;
}

export function Workspace({ token, connected, close, refresh }: {
  token: string; connected: boolean; close: () => void; refresh: () => void;
}) {
  const [states, setStates] = useState<Partial<Record<Platform, string>>>({});
  const [model, setModel] = useState('deepseek-flash');
  const [editing, edit] = useState(false);
  const [login, setLogin] = useState<Platform>();
  const [selected, select] = useState<Platform[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<Run[]>([]);
  const [id, view] = useState('');
  const [run, setRun] = useState<Detail>();
  const [revision, reload] = useState(0);
  const [retry, setRetry] = useState(false);
  const pending = useRef(false);
  const requestId = useRef('');
  const questions = text.split(/\r?\n/).filter(q => q.trim());
  const running = list.some(active) || active(run);
  const newestRefresh = useRef(refresh);
  newestRefresh.current = refresh;

  function connections() {
    if (!connected) return;
    setStates({});
    for (const p of platforms) {
      const update = (state: string) => setStates(prev => ({ ...prev, [p]: state }));
      if (p === 'deepseek') {
        void call<{deepseek: { configured: boolean; model: string }}>(token, 'qa/config').then(result => {
          update(result.deepseek.configured ? 'ready' : 'missing');
          setModel(result.deepseek.model);
        }).catch(() => update('offline'));
      } else {
        void call<{state: string}>(token, 'qa/login/' + p).then(s => update(s.state)).catch(() => update('offline'));
      }
    }
  }
  useEffect(connections, [token, connected]);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const history = await call<Run[]>(token, 'runs?page=' + page);
        if (!live) return;
        setList(history);
        const nextId = id || history[0]?.id;
        if (!nextId) return;
        const detail = await call<Detail>(token, 'runs/' + nextId);
        if (!live) return;
        setRun(detail);
        setRetry(false);
        if (active(detail) || history.some(active)) timer = setTimeout(read, 3000);
        else newestRefresh.current();
      } catch {
        if (live) { setRetry(true); timer = setTimeout(read, 5000); }
      }
    }
    setRun(undefined);
    void read();
    return () => { live = false; clearTimeout(timer); };
  }, [id, page, token, revision]);

  async function change(p: Platform, config?: {key: string; model: string}) {
    setBusy(true);
    warn('');
    try {
      if (p === 'deepseek') await call(token, 'qa/config/deepseek', config ? 'PUT' : 'DELETE', config);
      else await call(token, 'qa/login/' + p, 'POST', { action: 'disconnect' });
      select(prev => prev.filter(v => v !== p));
      connections();
    } catch (e) { warn((e as Error).message); }
    finally { setBusy(false); edit(false); }
  }

  async function submit() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    warn('');
    try {
      requestId.current ||= crypto.randomUUID();
      const receipt = await call<{id: string}>(token, 'runs', 'POST',
        { questions, platforms: selected, requestId: requestId.current });
      setPage(1);
      view(receipt.id);
      requestId.current = '';
      setText('');
    } catch (e) {
      if ([400, 409].includes((e as { status: number }).status)) requestId.current = '';
      warn((e as Error).message + '。请先查看历史，确认是否受理。');
    } finally {
      pending.current = false;
      setBusy(false);
      reload(v => v + 1);
    }
  }

  return <Drawer open title="联问工作台" size={760} onClose={() => { close(); refresh(); }}>
    <div className="qa">
      {connected ? <>
        <div className="qa-row"><strong>平台连接</strong>
          <Button size="small" onClick={connections} icon={<ReloadOutlined />}>检查连接</Button></div>
        <div className="qa-platforms">{platforms.map(p => {
          const ready = states[p] === 'ready';
          const web = p !== 'deepseek';
          return <div key={p}>
            <Checkbox checked={selected.includes(p)} disabled={!ready || busy} onChange={e => {
              requestId.current = '';
              select(e.target.checked ? [...selected,p] : selected.filter(v => v !== p));
            }}>{labels[p]}</Checkbox>
            <small>{stateLabel[states[p] ?? 'loading']}</small>
            {(!web || !ready || run?.paused.includes(p)) &&
              <Button size="small" type="link" disabled={busy || (!web && running)}
                onClick={() => web ? setLogin(p) : edit(true)}>{web ? '登录' : '配置'}</Button>}
            {ready && <Popconfirm title={web ? '确定断开本工作区连接？' : '确认移除密钥？'}
              okText="确认" cancelText="取消" onConfirm={() => change(p)}>
              <Button size="small" type="link" disabled={busy || running}>{web ? '断开' : '移除'}</Button>
            </Popconfirm>}
          </div>;
        })}</div>
        <Input.TextArea rows={4} value={text} disabled={busy || running}
          placeholder="每行一个问题，最多 10 题。请勿填写个人信息。"
          onChange={e => { setText(e.target.value); requestId.current = ''; }} />
        <div className="qa-row">
          <small>{questions.length} 题 × {selected.length} 个平台 · 提交后会发送原题，可能产生费用</small>
          <Button type="primary" loading={busy} disabled={running || !selected.length || !questions.length ||
            questions.length > 10 || questions.some(q => q.length > 4000) || selected.some(p => states[p] !== 'ready')}
            onClick={submit}>开始提问</Button>
        </div>
      </> : <Alert type="info" title="采集未启用，仍可查看已保存的历史。" />}
      {error && <Alert type="warning" title={error} />}
      <div className="qa-row"><h3>历史批次</h3>
        <Button size="small" disabled={page === 1} onClick={() => { view(''); setPage(page - 1); }}>上一页</Button>
        <Button size="small" disabled={list.length < 20} onClick={() => { view(''); setPage(page + 1); }}>下一页</Button>
      </div>
      {retry && <Alert type="warning" title="读取失败，正在重试查询，不会重新提交。" />}
      {list.length ? <select className="qa-history" aria-label="选择历史批次" value={id || list[0].id}
        onChange={e => view(e.target.value)}>
        {list.map(row => <option key={row.id} value={row.id}>{date(row)} · {statuses[row.status]} · {progress(row)} · {row.questions[0].slice(0,32)}</option>)}
      </select> : <small>暂无历史批次</small>}
      {run && <Results run={run} />}
    </div>
    {login && <WebLogin token={token} platform={login} close={() => { setLogin(undefined); connections(); }} />}
    <Modal title="配置 DeepSeek" open={editing} destroyOnHidden onCancel={() => edit(false)} footer={null}>
      <form className="qa" onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void change('deepseek', { key: String(data.get('key')).trim(), model: String(data.get('model')).trim() });
      }}>
        <Input.Password required autoComplete="off" name="key" placeholder="个人 API Key" />
        <Input name="model" required defaultValue={model} placeholder="模型名称" />
        <small>由联问加密保存密钥。已配置仅表示保存成功。</small>
        <Button type="primary" htmlType="submit" loading={busy}>保存配置</Button>
      </form>
    </Modal>
  </Drawer>;
}
