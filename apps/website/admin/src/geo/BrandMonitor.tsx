import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Modal } from 'antd';
import { DeleteOutlined, EditOutlined, HomeOutlined, LockOutlined, PlusOutlined } from '@ant-design/icons';
import { call, RequestError } from './data';

const capacity = 10;
const keyOf = (value: string) => value.normalize('NFKC').replace(/[*_`]/g, '').trim().toLowerCase();

function checkNames(names: string[], own: string) {
  if (names.length > capacity) return '最多监控 10 个对比品牌，请减少品牌数量。';
  const seen = new Set<string>();
  for (const name of names) {
    const key = keyOf(name);
    if (name.length > 100) return '每个品牌名称最多 100 个字符。';
    if (!/[\p{L}\p{N}]/u.test(key)) return '品牌名称需要包含文字或数字。';
    if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}|]/u.test(name.normalize('NFKC'))) return '请去掉品牌名中的竖线和特殊控制字符。';
    if (key === keyOf(own)) return '本园已固定监控，无需重复添加。';
    if (seen.has(key)) return '品牌名称重复，请检查名单。';
    seen.add(key);
  }
  return '';
}

type Props = { own: string; competitors: string[]; version: number; reload: () => void };

function BrandEditor({ own, competitors, version, reload, close }: Props & { close: () => void }) {
  const [rows, setRows] = useState(competitors);
  const [text, setText] = useState('');
  const [edit, setEdit] = useState<{ index: number; value: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'conflict' | 'request' | 'invalid'>();
  const roster = useRef<HTMLUListElement>(null);
  const [dialog, context] = Modal.useModal();
  const additions = text.split(/\r\n?|\n/).map(value => value.trim()).filter(Boolean);
  const updated = edit ? rows.map((name, i) => i === edit.index ? edit.value.trim() : name) : rows;
  const next = [...updated, ...additions];
  const full = rows.length >= capacity;
  const changed = JSON.stringify(rows) !== JSON.stringify(competitors);
  const dirty = changed || !!text.trim() || !!(edit && edit.value !== rows[edit.index]);
  const warning = checkNames(edit ? updated : next, own);
  const locked = busy || error === 'conflict';
  const canAdd = !locked && !edit && !warning && !!additions.length;
  const canSave = !locked && !edit && !warning && (changed || !!additions.length);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function dismiss(refresh = false) {
    if (busy) return;
    const leave = () => { close(); if (refresh || error === 'conflict') reload(); };
    if (!dirty) return leave();
    dialog.confirm({
      title: '放弃未保存的修改？',
      content: refresh ? '将放弃当前输入，重新读取最新监控名单。' : '关闭后，本次对名单的修改将丢失。',
      okText: '放弃修改', cancelText: '继续编辑', onOk: leave,
    });
  }

  function add() {
    if (!canAdd) return;
    setRows(next);
    setText('');
    requestAnimationFrame(() => {
      if (roster.current) roster.current.scrollTop = roster.current.scrollHeight;
    });
  }

  function confirmEdit() {
    if (warning) return;
    setRows(updated);
    setEdit(undefined);
  }

  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError(undefined);
    try {
      await call('brands', 'PUT', { version, competitors: next });
      close();
      reload();
    } catch (e) {
      const status = e instanceof RequestError ? e.status : 0;
      setError(status === 409 ? 'conflict' : status === 400 ? 'invalid' : 'request');
    } finally {
      setBusy(false);
    }
  }

  return <Modal open centered width={560} title="管理监控品牌" okText="保存名单" cancelText="取消"
    onOk={save} onCancel={() => dismiss()} confirmLoading={busy} closable={!busy} keyboard={!busy}
    okButtonProps={{ disabled: !canSave }} cancelButtonProps={{ disabled: busy }}>
    {context}
    <div className="brand-editor">
      <div className="brand-fixed"><LockOutlined /><strong>{own}</strong><span>本园 · 不占名额</span></div>
      <div className="brand-editor-title">
        <strong>对比品牌</strong>
        <span aria-live="polite">{rows.length} / {capacity}</span>
      </div>
      <div className="brand-add">
        <Input.TextArea aria-label="品牌名称" autoSize={{ minRows: 1, maxRows: 4 }} disabled={full || locked || !!edit}
          placeholder={full ? '已达到上限' : '输入品牌全名，可粘贴多行'} value={text}
          status={warning && !edit ? 'error' : undefined} onChange={e => setText(e.target.value)}
          onPressEnter={e => {
            if (e.nativeEvent.isComposing || e.shiftKey) return;
            e.preventDefault();
            add();
          }} />
        <Button icon={<PlusOutlined />} aria-label="添加品牌" onClick={add} disabled={!canAdd}>添加品牌</Button>
      </div>
      {warning ? <div className="brand-warning" role="alert">{warning}</div> :
        <div className="brand-help">{full ? '已达 10 个品牌上限，请先移除一个品牌。'
          : additions.length && !edit ? '保存时将一并添加输入框中的 ' + additions.length + ' 个品牌。'
          : '每行一个品牌，按回车添加，Shift + 回车换行。'}</div>}
      {rows.length > 0 && <ul className="brand-roster" aria-label="对比品牌名单" ref={roster}>
        {rows.map((name, index) => <li key={index}>
          <span className="brand-index">{index + 1}</span>
          {edit?.index === index ? <>
            <Input autoFocus aria-label="修改品牌名称" value={edit.value} onChange={e => setEdit({ index, value: e.target.value })}
              onPressEnter={e => { if (!e.nativeEvent.isComposing) confirmEdit(); }} />
            <Button type="link" onClick={confirmEdit} disabled={!!warning}>确认修改</Button>
            <Button type="text" onClick={() => setEdit(undefined)}>放弃</Button>
          </> : <>
            <span className="brand-label">{name}</span>
            <Button type="text" icon={<EditOutlined />} aria-label={'编辑' + name} title="编辑"
              disabled={locked || !!edit} onClick={() => setEdit({ index, value: name })} />
            <Button type="text" danger icon={<DeleteOutlined />} aria-label={'移除' + name} title="移除"
              disabled={locked || !!edit} onClick={() => setRows(rows.filter((_, i) => i !== index))} />
          </>}
        </li>)}
      </ul>}
      <p className="brand-help">保存后会用已有的有效回答重新统计，后续检测也会使用这份名单。修改名单不会发起新检测。</p>
      {error && <Alert type="warning" showIcon
        title={error === 'conflict' ? '监控名单已更新，当前输入已保留。' : error === 'invalid'
          ? '名单未保存，请检查品牌名称和数量。' : '未能确认保存结果，当前输入已保留。请重试或重新读取名单。'}
        action={<Button size="small" onClick={() => dismiss(true)}>重新读取</Button>} />}
    </div>
  </Modal>;
}

export function BrandMonitor(props: Props) {
  const [open, setOpen] = useState(false);
  const count = props.competitors.length;
  return <div className="brand-monitor">
    <strong><HomeOutlined />{props.own}</strong>
    <span>对比品牌 <b>{count} / {capacity}</b></span>
    <Button type="primary" icon={<PlusOutlined />} aria-label="管理监控品牌" onClick={() => setOpen(true)}>
      管理监控品牌
    </Button>
    {open && <BrandEditor {...props} close={() => setOpen(false)} />}
  </div>;
}
