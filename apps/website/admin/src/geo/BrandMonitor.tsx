import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Modal } from 'antd';
import { DeleteOutlined, EditOutlined, HomeOutlined, PlusOutlined } from '@ant-design/icons';
import { call, RequestError } from './data';

export type Profile = { name: string; aliases: string[] };
type Props = { profiles: Profile[]; version: number; reload: () => void };
type Edit = { index: number; name: string; aliases: string };
const capacity = 10;
const aliasLimit = 10;
const keyOf = (value: string) => value.normalize('NFKC').replace(/[*_`]/g, '').trim().toLowerCase();
const lines = (value: string) => value.split(/\r\n?|\n/).map(v => v.trim()).filter(Boolean);

function checkNames(profiles: Profile[]) {
  if (profiles.length > capacity + 1) return '最多监控 10 个对比品牌，请减少品牌数量。';
  const seen = new Set<string>();
  for (const { name, aliases } of profiles) {
    if (!name) return '请填写名称。';
    if (aliases.length > aliasLimit) return '每个品牌最多设置 10 个别名。';
    for (const value of [name, ...aliases]) {
      if (value.length > 100) return '每个名称或别名最多 100 个字符。';
      const key = keyOf(value);
      if (!/[\p{L}\p{N}]/u.test(key)) return '名称和别名需要包含文字或数字。';
      if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}|]/u.test(value.normalize('NFKC'))) return '请去掉竖线和特殊控制字符。';
      if (seen.has(key)) return '「' + value + '」与已有名称或别名重复。';
      seen.add(key);
    }
  }
  return '';
}

function AliasField({ value, change, label, disabled }: { value: string; change: (value: string) => void; label: string; disabled?: boolean }) {
  const count = lines(value).length;
  return <label className="brand-field">
    <span>别名 <small>每行一个 · {count} / {aliasLimit}</small></span>
    <Input.TextArea aria-label={label} disabled={disabled} autoSize={{ minRows: 2, maxRows: 5 }} placeholder="选填，可填写常用简称、旧名等"
      value={value} onChange={e => change(e.target.value)} status={count > aliasLimit ? 'error' : undefined} />
  </label>;
}

function BrandEditor({ profiles, version, reload, close }: Props & { close: () => void }) {
  const [rows, setRows] = useState(profiles);
  const [text, setText] = useState('');
  const [aliases, setAliases] = useState<string>();
  const [edit, setEdit] = useState<Edit>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'conflict' | 'request' | 'invalid'>();
  const roster = useRef<HTMLUListElement>(null);
  const [dialog, context] = Modal.useModal();
  const additions = lines(text);
  const pending = lines(aliases ?? '');
  const next = edit
    ? rows.map((p, i) => i === edit.index ? { name: edit.name.trim(), aliases: lines(edit.aliases) } : p)
    : [...rows, ...additions.map(name => ({ name, aliases: pending }))];
  const full = rows.length - 1 >= capacity;
  const changed = JSON.stringify(rows) !== JSON.stringify(profiles);
  const edited = edit && (edit.name !== rows[edit.index].name || edit.aliases !== rows[edit.index].aliases.join('\n'));
  const dirty = changed || !!text.trim() || !!pending.length || !!edited;
  const warning = !edit && pending.length && additions.length !== 1
    ? '填写别名时请只输入一个品牌。批量添加后可逐个编辑别名。' : checkNames(next);
  const locked = busy || error === 'conflict';
  const canAdd = !locked && !edit && !warning && !!additions.length;
  const canSave = !locked && !warning && (!!edit || changed || !!additions.length);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function dismiss(refresh = false) {
    if (busy) return;
    const leave = () => {
      if (edit) return setEdit(undefined);
      close();
      if (refresh || error === 'conflict') reload();
    };
    if (edit ? !edited : !dirty) return leave();
    dialog.confirm({
      title: '放弃未保存的修改？',
      content: edit ? '本次编辑的名称与别名将丢失。' : refresh ? '将放弃当前输入，重新读取最新监控名单。' : '关闭后，本次对名单的修改将丢失。',
      okText: '放弃修改', cancelText: '继续编辑', onOk: leave,
    });
  }

  function add() {
    if (!canAdd) return;
    setRows(next);
    setText('');
    setAliases(undefined);
    requestAnimationFrame(() => {
      if (roster.current) roster.current.scrollTop = roster.current.scrollHeight;
    });
  }

  async function save() {
    if (!canSave) return;
    if (edit) {
      setRows(next);
      setEdit(undefined);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await call('brands', 'PUT', { version, profiles: next });
      close();
      reload();
    } catch (e) {
      const status = e instanceof RequestError ? e.status : 0;
      setError(status === 409 ? 'conflict' : status === 400 ? 'invalid' : 'request');
    } finally {
      setBusy(false);
    }
  }

  function row(index: number) {
    const { name, aliases } = rows[index];
    return <>
      {index === 0 ? <HomeOutlined /> : <span className="brand-index">{index}</span>}
      <div className="brand-label">
        <strong>{name}</strong>
        {aliases.length > 0 && <small title={aliases.join('、')}>别名 · {aliases.join('、')}</small>}
      </div>
      <Button type="text" icon={<EditOutlined />} aria-label={index ? '编辑' + name : '编辑本园'}
        disabled={locked} onClick={() => setEdit({ index, name, aliases: aliases.join('\n') })}>编辑</Button>
      {index > 0 && <Button type="text" danger icon={<DeleteOutlined />} aria-label={'移除' + name} title="移除"
        disabled={locked} onClick={() => setRows(rows.filter((_, i) => i !== index))} />}
    </>;
  }

  return <Modal open centered width={560} title="管理监控品牌" okText={edit ? '确认修改' : '保存名单'} cancelText={edit ? '返回名单' : '取消'}
    onOk={save} onCancel={() => dismiss()} confirmLoading={busy} closable={!busy} keyboard={!busy}
    okButtonProps={{ disabled: !canSave, 'aria-label': edit ? '确认修改' : '保存名单' }} cancelButtonProps={{ disabled: busy }}>
    {context}
    <div className="brand-editor">
      {edit ? <>
        <label className="brand-field">
          <span>{edit.index ? '对比品牌名称' : '本园名称'}</span>
          <Input autoFocus aria-label={edit.index ? '修改品牌名称' : '修改本园名称'} value={edit.name}
            onChange={e => setEdit({ ...edit, name: e.target.value })}
            onPressEnter={e => { if (!e.nativeEvent.isComposing) void save(); }} />
        </label>
        <AliasField label="品牌别名" value={edit.aliases} change={aliases => setEdit({ ...edit, aliases })} />
        {warning && <div className="brand-warning" role="alert">{warning}</div>}
        <p className="brand-help">{!edit.index && '本园名称仅用于 GEO 监控。'}如需继续识别旧名，请将旧名加入别名。确认修改后，请在名单中保存。</p>
      </> : <>
        <div className="brand-editor-title"><strong>本园</strong><small>不占对比名额</small></div>
        <div className="brand-owner">{row(0)}</div>
        <div className="brand-editor-title">
          <strong>对比品牌</strong>
          <span aria-live="polite">{rows.length - 1} / {capacity}</span>
        </div>
        <div className="brand-add">
          <Input.TextArea aria-label="品牌名称" autoSize={{ minRows: 1, maxRows: 4 }} disabled={full || locked}
            placeholder={full ? '已达到上限' : '输入品牌全名，每行一个'} value={text}
            status={warning ? 'error' : undefined} onChange={e => setText(e.target.value)}
            onPressEnter={e => {
              if (e.nativeEvent.isComposing || e.shiftKey) return;
              e.preventDefault();
              add();
            }} />
          <Button icon={<PlusOutlined />} aria-label="添加品牌" onClick={add} disabled={!canAdd}>添加品牌</Button>
        </div>
        {!full && aliases === undefined && additions.length <= 1 && <Button type="link" className="brand-alias-add"
          disabled={locked} onClick={() => setAliases('')}>同时添加别名</Button>}
        {aliases !== undefined && <AliasField label="新品牌别名" disabled={locked} value={aliases} change={setAliases} />}
        {warning ? <div className="brand-warning" role="alert">{warning}</div> :
          <div className="brand-help">{full ? '已达 10 个品牌上限，请先移除一个品牌。'
            : additions.length ? '保存时将一并添加输入框中的 ' + additions.length + ' 个品牌。'
            : '回车添加，Shift + 回车换行。批量添加后可逐个编辑别名。'}</div>}
        {rows.length > 1 && <ul className="brand-roster" aria-label="对比品牌名单" ref={roster}>
          {rows.slice(1).map(({ name }, i) => <li key={name}>{row(i + 1)}</li>)}
        </ul>}
        <p className="brand-help">每个品牌可设置 10 个别名。同一条回答提及多个别名只计一次。保存后会重新统计历史有效回答，不会发起新检测。</p>
        {error && <Alert type="warning" showIcon
          title={error === 'conflict' ? '监控名单已更新，当前输入已保留。' : error === 'invalid'
            ? '名单未保存，请检查名称、别名和数量。' : '未能确认保存结果，当前输入已保留。请重试或重新读取名单。'}
          action={<Button size="small" onClick={() => dismiss(true)}>重新读取</Button>} />}
      </>}
    </div>
  </Modal>;
}

export function BrandMonitor(props: Props) {
  const [open, setOpen] = useState(false);
  const [own] = props.profiles;
  return <div className="brand-monitor">
    <strong><HomeOutlined />{own.name}</strong>
    <span>
      {own.aliases.length > 0 && <span title={own.aliases.join('、')}>本园别名 <b>{own.aliases.length}</b> · </span>}
      对比品牌 <b>{props.profiles.length - 1} / {capacity}</b>
    </span>
    <Button type="primary" icon={<EditOutlined />} aria-label="管理监控品牌" onClick={() => setOpen(true)}>
      管理监控品牌
    </Button>
    {open && <BrandEditor {...props} close={() => setOpen(false)} />}
  </div>;
}
