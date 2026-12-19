import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Skeleton } from 'antd';
import {
  CheckCircleOutlined, CopyOutlined, DeleteOutlined, PlayCircleOutlined, PlusOutlined,
  ReloadOutlined, SaveOutlined,
} from '@ant-design/icons';
import { call, formattedTime, labels, platforms, RequestError, useGeo, type Availability, type Settings } from './data';
import { PlatformIcon } from './Shared';
import { History, useHistory } from './History';
import './management.css';

const nonblank = (line: string) => line.trim().length > 0;
const lines = (text: string) => text.split(/\r\n?|\n/).filter(nonblank);
const tooLong = (line: string) => line.length > 4000;

function Questions({ rows, change, disabled }: {
  rows: string[]; change: (rows: string[]) => void; disabled: boolean;
}) {
  const [bulk, paste] = useState<string>();
  const incoming = lines(bulk ?? '');
  const existing = rows.filter(nonblank);
  const warning = existing.length + incoming.length > 10 ? '合并后会超过 10 题，请减少问题数量。'
    : incoming.some(tooLong) ? '单个问题不能超过 4000 字。' : '';
  const inputs = useRef<(ComponentRef<typeof Input.TextArea> | null)[]>([]);
  function append() {
    const index = rows.length;
    change([...rows, '']);
    requestAnimationFrame(() => inputs.current[index]?.focus());
  }

  return <div className="questions">
    <div className="edit-heading">
      <h2>问题设置</h2>
      <span>{existing.length} / 10</span>
      <Button size="small" type="link" icon={<CopyOutlined />} disabled={disabled || existing.length === 10}
        onClick={() => paste('')}>批量粘贴</Button>
    </div>
    <div className="form-note">每行一个问题，重复问题将分别检测。请勿填写个人信息。</div>
    <div className="question-list">
      {rows.map((value, i) => <div key={i} className="question-row">
        <span className="question-number">{i + 1}</span>
        <Input.TextArea aria-label={'问题 ' + (i + 1)} value={value} autoSize={{ minRows: 1, maxRows: 5 }}
          ref={node => { inputs.current[i] = node; }} status={tooLong(value) ? 'error' : undefined}
          disabled={disabled} placeholder="输入想在 AI 平台上检测的问题"
          onChange={e => change(rows.map((v, j) => j === i ? e.target.value : v))}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (i < rows.length - 1) inputs.current[i + 1]?.focus();
            else if (rows.length < 10 && nonblank(value)) append();
          }}
          onPaste={event => {
            const text = event.clipboardData.getData('text');
            if (!/[\r\n]/.test(text)) return;
            event.preventDefault();
            if (!nonblank(value) && existing.length + lines(text).length <= 10) {
              change([...rows.slice(0, i), ...lines(text), ...rows.slice(i + 1)].filter(nonblank));
            } else paste(text);
          }} />
        <Button type="text" aria-label={'删除问题 ' + (i + 1)} disabled={disabled || (rows.length === 1 && !value)}
          icon={<DeleteOutlined />} onClick={() => change(rows.filter((_, j) => j !== i))} />
      </div>)}
    </div>
    {existing.some(tooLong) && <div role="alert" className="invalid">单个问题不能超过 4000 字。</div>}
    <Button type="dashed" block icon={<PlusOutlined />} disabled={disabled || rows.length >= 10} onClick={append}>
      添加问题
    </Button>
    <Modal open={bulk !== undefined} title="批量粘贴" okText={'添加 ' + incoming.length + ' 个问题'} cancelText="取消"
      okButtonProps={{ disabled: !!warning || incoming.length === 0 }}
      onCancel={() => paste(undefined)} onOk={() => { change([...existing, ...incoming]); paste(undefined); }}>
      <Input.TextArea rows={7} aria-label="批量问题" placeholder="每行一个问题，空行自动忽略"
        value={bulk ?? ''} onChange={e => paste(e.target.value)} />
      <div className={warning ? 'invalid' : 'form-note'}>
        {warning || '将追加到已有问题之后，最多还能添加 ' + (10 - existing.length) + ' 题。'}
      </div>
    </Modal>
  </div>;
}

function Editor({ initial, history, reload }: {
  initial: Settings; history: ReturnType<typeof useHistory>; reload: () => void;
}) {
  const [saved, markSaved] = useState(initial);
  const [rows, setRows] = useState(initial.questions);
  const [selected, select] = useState(initial.platforms);
  const [checking, check] = useState(0);
  const availability = useGeo<Availability>('platforms', history.completed + checking);
  const [busy, setBusy] = useState<'save' | 'start'>();
  const [message, notify] = useState('');
  const [conflict, setConflict] = useState(false);
  const pending = useRef(false);
  const request = useRef<string>('');
  const questions = rows.filter(nonblank);
  const draft = { questions, platforms: selected };
  const changed = JSON.stringify(questions) !== JSON.stringify(saved.questions)
    || JSON.stringify(selected) !== JSON.stringify(saved.platforms);
  const available = availability && 'data' in availability
    ? availability.data.platforms.filter(p => p.available).map(p => p.platform) : [];
  const blocked = selected.some(p => !available.includes(p));
  const canStart = questions.length && selected.length && !blocked && !history.running && !history.checking;
  const cannotSave = !!busy || conflict || questions.some(tooLong);

  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  function edit() {
    notify('');
    request.current = '';
  }

  async function submit(start: boolean) {
    if (pending.current || cannotSave || (start && !canStart)) return;
    pending.current = true;
    setBusy(start ? 'start' : 'save');
    notify('');
    let sending = false;
    try {
      if (changed) {
        const result = await call<Settings>('settings', 'PUT', { ...draft, version: saved.version });
        markSaved(result);
      }
      if (!start) return;
      sending = true;
      request.current ||= crypto.randomUUID();
      await call<{ id: string }>('runs', 'POST', { ...draft, requestId: request.current });
      request.current = '';
    } catch (error) {
      const status = error instanceof RequestError ? error.status : 0;
      if (error instanceof RequestError && status === 403) {
        notify(error.message + ' 当前输入已保留。');
      } else if (!sending && status === 409) {
        setConflict(true);
      } else if (status === 400) {
        notify('请检查问题长度和所选平台。');
      } else if (!sending) {
        notify('设置保存失败，请稍后重试。');
      } else if (status === 409) {
        request.current = '';
        notify('已有检测记录，请在历史记录中查看。');
      } else {
        notify('请先在历史记录中确认检测进度。');
      }
    } finally {
      pending.current = false;
      setBusy(undefined);
      if (sending) history.latest();
    }
  }

  return <div className="panel geo-editor">
    <div className="editor-columns">
      <Questions rows={rows.length ? rows : ['']} disabled={!!busy} change={next => { edit(); setRows(next); }} />
      <div className="platform-options">
        <div className="edit-heading">
          <h2>平台选择</h2>
          <span>可多选</span>
          <Button type="link" size="small" icon={<ReloadOutlined />} loading={!availability}
            disabled={!!busy} onClick={() => check(n => n + 1)}>刷新状态</Button>
        </div>
        <div className="options-grid">
          {platforms.map(p => {
            const ready = available.includes(p);
            const chosen = selected.includes(p);
            return <Checkbox key={p} className="platform-choice" checked={chosen} disabled={!!busy || (!ready && !chosen)}
              onChange={e => {
                edit();
                select(e.target.checked ? [...selected, p] : selected.filter(id => id !== p));
              }}>
              <PlatformIcon platform={p} />
              <strong>{labels[p]}</strong>
              <span className={'availability' + (ready ? ' available' : '')}>
                {!availability ? '检查中' : ready ? '可用' : '暂不可用'}
              </span>
            </Checkbox>;
          })}
        </div>
        {availability && 'error' in availability ? <div className="form-note">暂时无法读取平台状态，请稍后刷新。</div>
          : availability && blocked ? <div className="form-note">请取消勾选暂不可用的平台，或稍后刷新状态。</div>
          : availability && !available.length && <div className="form-note">可先保存问题，待平台可用后再开始检测。</div>}
      </div>
    </div>
    {conflict && <Alert showIcon type="warning" title="其他人已更新本园设置。请复制需要保留的修改，再载入最新设置。"
      action={<Button size="small" onClick={reload}>载入最新设置</Button>} />}
    {message && <Alert type="warning" showIcon title={message} />}
    <div className="editor-actions">
      <div>
        <b>{questions.length}</b> 个问题 × <b>{selected.length}</b> 个平台
        <span className="estimate">最多计 <b>{questions.length * selected.length}</b> 次</span>
        <div className="form-note">只计入完整且联网已验证的回答。</div>
      </div>
      <span role="status" className="saved-state">{changed ? '设置尚未保存' :
        saved.updatedAt && <><CheckCircleOutlined /> 已保存于 {formattedTime(saved.updatedAt)}</>}</span>
      <div className="editor-buttons">
        <Button icon={<SaveOutlined />} loading={busy === 'save'} disabled={cannotSave || !changed}
          onClick={() => void submit(false)}>保存设置</Button>
        <Button type="primary" icon={<PlayCircleOutlined />} loading={busy === 'start'}
          disabled={cannotSave || !canStart} onClick={() => void submit(true)}>{history.running ? '检测中' : '开始检测'}</Button>
      </div>
    </div>
  </div>;
}

export default function Management() {
  const [revision, reload] = useState(0);
  const settings = useGeo<Settings>('settings', revision);
  const history = useHistory();
  const retry = () => reload(n => n + 1);
  return <div className="management">
    <h1>GEO管理</h1>
    {!settings ? <Skeleton active /> : 'error' in settings ?
      <Alert type="warning" showIcon title="无法读取本园设置" action={<Button onClick={retry}>重新加载</Button>} /> :
      <Editor initial={settings.data} reload={retry} history={history} />}
    <History history={history} />
  </div>;
}
