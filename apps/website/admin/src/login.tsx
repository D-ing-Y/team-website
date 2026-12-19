import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Input, Spin } from 'antd';
import { ArrowRightOutlined, ExportOutlined, LockOutlined, ReloadOutlined, UserOutlined } from '@ant-design/icons';

import WorkspaceSwitch from './WorkspaceSwitch';

export function PublicLink() {
  return <a className="public-link line" href="/" target="_blank" rel="noopener noreferrer">查看官网 <ExportOutlined /></a>;
}

function Published() {
  const [show, setShow] = useState(false);
  const [data, setData] = useState<{ title: string; paragraphs: string[]; healthy: boolean }>();
  async function refresh() {
    setShow(true);
    setData(undefined);
    try {
      const options = { signal: AbortSignal.timeout(8000), cache: 'no-store' as const };
      const [health, response] = await Promise.all([fetch('/api/health', options), fetch('/api/pages?path=/admissions', options)]);
      if (!health.ok || (!response.ok && response.status !== 404)) throw new Error();
      const page = response.ok ? await response.json() : null;
      setData({ title: page?.title ?? '暂无公开内容', healthy: true,
        paragraphs: page?.body.blocks.map((b: {text:string}) => b.text) ?? [] });
    } catch {
      setData({ title: '暂时无法读取公开版本，请检查服务后重试。', paragraphs: [], healthy: false });
    }
  }
  return <>
    <Button type="link" onClick={refresh}>查看公开版本与服务状态</Button>
    <Drawer title="发布检查" open={show} onClose={() => setShow(false)}
      extra={<Button icon={<ReloadOutlined />} loading={!data} onClick={refresh}>刷新</Button>}>
      {!data ? <Spin /> : <>
        <Alert showIcon type={data.healthy ? 'success' : 'error'} title={data.healthy ? '接口与数据库连接正常' : '服务检查失败'} />
        <h2>{data.title}</h2>
        {data.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        <Button href="/admissions" target="_blank" rel="noopener noreferrer">在官网查看</Button>
      </>}
    </Drawer>
  </>;
}

export type Credentials = { username: string; password: string; token?: string };

export function invitation() {
  const match = location.hash.match(/^#activate=([A-Za-z][A-Za-z0-9_-]{2,31})\.([\w-]{43})$/);
  if (!match) return null;
  history.replaceState(null, '', location.pathname);
  return { username: match[1], token: match[2] };
}

export default function Login({ login, busy, error, activation, geo = false }: {
  login: (credentials: Credentials) => void; busy: boolean; error: string;
  activation: ReturnType<typeof invitation>; geo?: boolean;
}) {
  const [username, setUsername] = useState(activation?.username ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const mismatch = activation && confirm && password !== confirm;
  const [name, setName] = useState('幼儿园官网');
  useEffect(() => {
    void fetch('/api/home', { cache: 'no-store', signal: AbortSignal.timeout(6000) })
      .then(r => r.ok ? r.json() : null)
      .then(home => { if (typeof home?.name === 'string') setName(home.name); })
      .catch(() => {});
  }, []);
  return (
    <div className={geo ? 'login-page geo-login' : 'login-page'}>
      <header className="topbar line"><WorkspaceSwitch geo={geo} disabled={busy || !!activation} /><PublicLink /></header>
      <main className="login-main">
        <div className="login-panel">
          <div className="login-art" style={{ backgroundImage: 'url(/garden.webp)' }}>
            <div><span>{geo ? 'GEO 数据分析' : '官网内容管理'}</span><h2>{name}</h2></div>
          </div>
          <form onSubmit={e => { e.preventDefault(); login({ username, password, token: activation?.token }); }}>
            <h1>{activation ? '设置登录密码' : geo ? '登录 GEO 工作台' : '登录官网工作台'}</h1>
            <p className="muted">{activation ? '设置完成后，用下方账号和自己的密码登录。' :
              '使用信息科管理员账号登录，登录后可在左上角切换工作台。'}</p>
            <label className="field">
              <span>管理员账号</span>
              <Input name="username" size="large" prefix={<UserOutlined />} autoComplete="username"
                required readOnly={!!activation} placeholder="请输入账号" autoCapitalize="none" spellCheck={false}
                maxLength={32} value={username} onChange={e => setUsername(e.target.value)} />
            </label>
            <label className="field">
              <span>{activation ? '新密码' : '密码'}</span>
              <Input.Password name="password" size="large" prefix={<LockOutlined />} required
                autoComplete={activation ? 'new-password' : 'current-password'} maxLength={128}
                placeholder={activation ? '至少 12 位，不含账号' : '请输入密码'} value={password} onChange={e => setPassword(e.target.value)} />
            </label>
            {activation && <label className="field">
              <span>确认密码</span>
              <Input.Password size="large" autoComplete="new-password" placeholder="再输入一次新密码"
                required maxLength={128} value={confirm} onChange={e => setConfirm(e.target.value)} />
              {mismatch && <small role="alert">两次输入的密码不一致</small>}
            </label>}
            {error && <Alert showIcon type="error" title={error} />}
            <Button loading={busy} disabled={!username.trim() || !password || (!!activation && password !== confirm)}
              size="large" block type="primary" htmlType="submit">
              {activation ? '设置密码并登录' : '登录'} <ArrowRightOutlined />
            </Button>
            {activation ? <a href="/admin/">返回登录</a> : !geo && <Published />}
          </form>
        </div>
      </main>
    </div>
  );
}
