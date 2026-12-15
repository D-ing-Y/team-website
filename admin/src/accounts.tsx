import { useEffect, useState } from 'react';
import { Alert, App, Button, Drawer, Input, Popconfirm, Tabs } from 'antd';
import { CopyOutlined, UserAddOutlined } from '@ant-design/icons';
import type { Account } from '../../shared/site';
import { api, RequestError } from './api';

const states = { active: '使用中', disabled: '已停用', expired: '邀请已过期', pending: '等待设置密码' };

export default function Accounts({ username, owner, temporary, passwordChanged, close, expired }: {
  owner: boolean; temporary: boolean; passwordChanged: () => void;
  username: string; close: () => void; expired: () => void;
}) {
  const { message } = App.useApp();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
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

  function manage(account: string, action: 'invite' | 'reset' | 'disable') {
    return run(async () => {
      const user = account.trim().toLowerCase();
      const result = await api<{ token?: string }>('accounts', 'POST', { username: user, action });
      setName('');
      setLink(result.token ? `${location.origin}/admin/#activate=${user}.${result.token}` : '');
      await refresh();
      if (!result.token) void message.success('已停用 ' + user);
    });
  }

  const team = <>
    <p className="hint">为每位同学或园方老师分配独立账号。受邀人可以编辑和发布内容，只有主管理员可以管理账号。</p>
    <form className="line invite" onSubmit={e => { e.preventDefault(); void manage(name, 'invite'); }}>
      <Input aria-label="新账号" placeholder="新账号，例如 teacher01" value={name} maxLength={32}
        autoCapitalize="none" spellCheck={false} onChange={e => setName(e.target.value)} />
      <Button type="primary" htmlType="submit" icon={<UserAddOutlined />} disabled={!name.trim()} loading={busy}>创建邀请</Button>
    </form>
    {link && <div className="invite-link">
      <b>请私下发送给本人，48 小时内有效</b>
      <Input.TextArea aria-label="邀请链接" autoSize readOnly value={link} onFocus={e => e.target.select()} />
      <Button icon={<CopyOutlined />} onClick={async () => {
        try { await navigator.clipboard.writeText(link); void message.success('已复制邀请链接'); }
        catch { void message.warning('请选中上方链接后复制。'); }
      }}>复制链接</Button>
      <p>链接只能使用一次，关闭后无法再次查看。如未保存，可重新邀请。</p>
    </div>}
    {accounts.filter(a => a.username !== username).map(a => (
      <div className="member-row line spread" key={a.username}>
        <div><strong>{a.username}</strong><p className="hint">{states[a.state]}</p></div>
        <div className="line">
          <Popconfirm title="生成新邀请并让该账号的旧密码和登录状态失效？" okText="重新邀请" cancelText="取消"
            onConfirm={() => manage(a.username, 'reset')}>
            <Button size="small" type="link" disabled={busy}>重新邀请</Button>
          </Popconfirm>
          {a.state !== 'disabled' && <Popconfirm title="停用该账号并结束现有登录？" okText="停用" cancelText="取消"
            onConfirm={() => manage(a.username, 'disable')}>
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
      void message.success('密码已更新，其他设备需重新登录。');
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
      { key: 'team', label: '团队成员', children: team },
      { key: 'password', label: '修改密码', children: security },
    ]} /> : security}
  </Drawer>;
}
