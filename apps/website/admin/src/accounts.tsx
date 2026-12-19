import { useEffect, useState } from 'react';
import { Alert, App, Button, Drawer, Input, Popconfirm, Tabs } from 'antd';
import type { Account } from '../../shared/site';
import { api, RequestError } from './api';

const states = { active: '无工作台权限', disabled: '已停用', expired: '邀请已过期', pending: '旧邀请已关闭' };

export default function Accounts({ username, owner, temporary, passwordChanged, close, expired }: {
  owner: boolean; temporary: boolean; passwordChanged: () => void;
  username: string; close: () => void; expired: () => void;
}) {
  const { message } = App.useApp();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(operation: () => Promise<void>) {
    setBusy(true); setError('');
    try { await operation(); }
    catch (e) {
      if (e instanceof RequestError && e.status === 401) expired();
      else setError(e instanceof Error ? e.message : '操作失败，请重试。');
    } finally { setBusy(false); }
  }

  async function refresh() { setAccounts(await api<Account[]>('accounts')); }
  useEffect(() => { if (owner) void run(refresh); }, []);

  function disable(username: string) {
    return run(async () => {
      await api('accounts', 'POST', { username, action: 'disable' });
      await refresh();
      void message.success('已停用 ' + username);
    });
  }

  const team = <>
    <p className="hint">官网工作台和 GEO 工作台共用信息科管理员账号。旧编辑账号无法进入这两个工作台。</p>
    <div className="member-row line spread"><strong>{username}</strong><span>信息科管理员</span></div>
    {accounts.filter(a => a.username !== username).map(a => (
      <div className="member-row line spread" key={a.username}>
        <div><strong>{a.username}</strong><p className="hint">{states[a.state]}</p></div>
        <div className="line">
          {a.state !== 'disabled' && <Popconfirm title="停用该账号并结束现有登录？" okText="停用" cancelText="取消"
            onConfirm={() => disable(a.username)}>
            <Button danger size="small" type="text" disabled={busy}>停用</Button>
          </Popconfirm>}
        </div>
      </div>
    ))}
  </>;

  const security = <form className="password-form" onSubmit={e => {
    e.preventDefault();
    void run(async () => {
      await api('password', 'PUT', { current, password });
      passwordChanged();
      void message.success('两个工作台的密码已更新，其他设备需重新登录。');
      close();
    });
  }}>
    <input name="username" hidden value={username} readOnly autoComplete="username" />
    <label className="field">当前密码<Input.Password name="current" value={current} autoComplete="current-password"
      onChange={e => setCurrent(e.target.value)} /></label>
    <label className="field">新密码<Input.Password name="new" placeholder="至少 12 位，不含账号" maxLength={128}
      value={password} autoComplete="new-password" onChange={e => setPassword(e.target.value)} /></label>
    <label className="field">确认新密码<Input.Password value={confirm} maxLength={128}
      autoComplete="new-password" onChange={e => setConfirm(e.target.value)} /></label>
    {confirm && password !== confirm && <p role="alert">两次输入的密码不一致</p>}
    <Button type="primary" loading={busy} disabled={!current || !password || password !== confirm}
      htmlType="submit">修改密码</Button>
  </form>;

  return <Drawer open title={`${owner ? '账号管理' : '我的账号'} · ${username}`} onClose={close} size={470}>
    {error && <Alert type="error" showIcon title={error} />}
    {owner ? <Tabs defaultActiveKey={temporary ? 'password' : 'team'} onChange={() => setError('')} items={[
      { key: 'team', label: '工作台权限', children: team },
      { key: 'password', label: '修改密码', children: security },
    ]} /> : security}
  </Drawer>;
}
