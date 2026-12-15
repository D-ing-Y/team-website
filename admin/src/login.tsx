import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Input, Spin } from 'antd';
import { ArrowRightOutlined, ExportOutlined, LockOutlined, ReloadOutlined } from '@ant-design/icons';

export function Brand() {
  return <div className="brand line"><img src="/icon.svg" alt="" />官网工作台</div>;
}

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

export default function Login({ login, busy, error }: {
  login: (password: string) => void; busy: boolean; error: string;
}) {
  const [password, setPassword] = useState('');
  const [name, setName] = useState('幼儿园官网');
  useEffect(() => {
    void fetch('/api/home', { cache: 'no-store', signal: AbortSignal.timeout(6000) })
      .then(r => r.ok ? r.json() : null)
      .then(home => { if (typeof home?.name === 'string') setName(home.name); })
      .catch(() => {});
  }, []);
  return (
    <div className="login-page">
      <header className="topbar line"><Brand /><PublicLink /></header>
      <main className="login-main">
        <div className="login-panel">
          <div className="login-art" style={{ backgroundImage: 'url(/garden.webp)' }}>
            <div><span>官网内容管理</span><h2>{name}</h2></div>
          </div>
          <form onSubmit={e => { e.preventDefault(); login(password); }}>
            <h1>登录工作台</h1>
            <p className="muted">编辑首页、替换图片，发布招生简章。</p>
            <label className="field">
              <span>管理口令</span>
              <Input.Password size="large" prefix={<LockOutlined />} autoComplete="current-password"
                placeholder="输入本网站的管理口令" value={password} onChange={e => setPassword(e.target.value)} />
            </label>
            {error && <Alert showIcon type="error" title={error} />}
            <Button loading={busy} disabled={!password} size="large" block type="primary" htmlType="submit">
              进入工作台 <ArrowRightOutlined />
            </Button>
            <Published />
          </form>
        </div>
      </main>
    </div>
  );
}
