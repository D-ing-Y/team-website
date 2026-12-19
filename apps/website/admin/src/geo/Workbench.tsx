import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, Badge, Button, ConfigProvider, Empty, Skeleton, Spin, Tag } from 'antd';
import {
  AimOutlined, BarChartOutlined, CheckCircleOutlined, ExportOutlined, FormOutlined, HomeOutlined,
  LogoutOutlined, PieChartOutlined, RadarChartOutlined, ReloadOutlined, SlidersOutlined,
} from '@ant-design/icons';
import { api } from '../api';
import Login, { type Credentials } from '../login';
import loginStyle from '../style.css?url';
import { call, RequestError } from './data';
import './workbench.css';

type Page = {
  title: string;
  publishedAt: string;
  body: { blocks: { type: string; text: string }[] };
};

type Result<T> = { value: T } | { error: true };

async function checkHealth(signal: AbortSignal) {
  const response = await fetch('/api/health', { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('服务检查失败');
  const health = await response.json();
  if (health.status !== 'ok' || health.database !== 'ok') throw new Error('服务尚未就绪');
  return true;
}

async function readPublishedPage(signal: AbortSignal): Promise<Page | null> {
  const response = await fetch('/api/pages?path=%2Fadmissions', { signal, cache: 'no-store' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('页面读取失败');
  const page: Page = await response.json();
  if (typeof page.title !== 'string' || !Number.isFinite(Date.parse(page.publishedAt))
      || !Array.isArray(page.body?.blocks)) {
    throw new Error('页面格式错误');
  }
  return page;
}

function PagePreview({ result }: { result?: Result<Page | null> }) {
  if (!result) return <Skeleton active paragraph={{ rows: 3 }} />;
  if ('error' in result) {
    return <Alert type="error" showIcon title="无法读取招生简章，请检查接口后重试。" />;
  }
  const page = result.value;
  if (!page) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="招生简章尚未发布" />;

  return (
    <>
      <div className="row">
        <h2>{page.title}</h2>
        <Tag color="success">已发布</Tag>
      </div>
      <time dateTime={page.publishedAt}>
        发布时间　{new Date(page.publishedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}（北京时间）
      </time>
      {page.body.blocks.map((block, index) =>
        block?.type === 'paragraph' && typeof block.text === 'string' && <p key={index}>{block.text}</p>
      )}
      <Button href="/admissions" target="_blank" rel="noopener noreferrer" icon={<ExportOutlined />}>
        在官网查看
      </Button>
    </>
  );
}

function Publication() {
  const [attempt, setAttempt] = useState(0);
  const [health, setHealth] = useState<Result<boolean>>();
  const [page, setPage] = useState<Result<Page | null>>();

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    const load = async <T,>(request: Promise<T>, save: (result: Result<T>) => void) => {
      try {
        const value = await request;
        if (!controller.signal.aborted) save({ value });
      } catch {
        if (!controller.signal.aborted) save({ error: true });
      }
    };
    void load(checkHealth(signal), setHealth);
    void load(readPublishedPage(signal), setPage);
    return () => controller.abort();
  }, [attempt]);

  function refresh() {
    setHealth(undefined);
    setPage(undefined);
    setAttempt(attempt + 1);
  }

  return (
    <div className="publication">
      <div className="row">
        <h1>发布检查</h1>
        <Button type="primary" loading={!page || !health} icon={<ReloadOutlined />} onClick={refresh}>
          刷新
        </Button>
      </div>
      <section aria-label="服务状态" aria-live="polite">
        {!health && <Badge status="processing" text="正在检查服务" />}
        {health && ('error' in health
          ? <Alert type="warning" showIcon title="服务检查失败，请检查后端与数据库连接。" />
          : <Badge status="success" text="接口与数据库连接正常" />)}
      </section>
      <article aria-label="招生简章公开版本" aria-live="polite">
        <PagePreview result={page} />
      </article>
    </div>
  );
}

const Dashboard = lazy(() => import('./Dashboard'));
const Mentions = lazy(() => import('./Mentions'));
const Brands = lazy(() => import('./Brands'));
const Management = lazy(() => import('./Management'));
const Writer = lazy(() => import('./Writer'));
const writing = { path: '/admin/geo?tab=writer', label: '内容优化', icon: <FormOutlined />, Page: Writer };
const publication = { path: '/admin/publication', label: '发布检查', icon: <CheckCircleOutlined />, Page: Publication };
const analysis = [
  { path: '/admin/dashboard', label: '数据总览', icon: <PieChartOutlined />, Page: Dashboard },
  { path: '/admin/mentions', label: '提及率', icon: <AimOutlined />, Page: Mentions },
  { path: '/admin/brands', label: '品牌对比', icon: <BarChartOutlined />, Page: Brands },
  { path: '/admin/geo', label: 'GEO管理', icon: <SlidersOutlined />, Page: Management },
];
const path = location.pathname.replace(/\/$/, '');
const current = path === '/admin/geo' && new URLSearchParams(location.search).get('tab') === 'writer'
  ? writing : analysis.find(item => item.path === path) ?? publication;
function navLink(item: typeof current) {
  return <a key={item.path} href={item.path} aria-current={current === item ? 'page' : undefined}>
    {item.icon}{item.label}
  </a>;
}
document.title = current.label + ' · 官网工作台';

const denied = '当前账号没有 GEO 检测权限，请使用官网主管理员账号。';

function Workbench() {
  const [state, setState] = useState<'loading' | 'login' | 'ready' | 'unavailable'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function endSession(status?: number) {
    setState('login');
    setError(status === 403 ? denied : status === 401 ? '登录已失效，请重新登录。' : '');
  }

  async function check() {
    try {
      await call('session');
      setState('ready');
    } catch (e) {
      if (e instanceof RequestError && [401, 403].includes(e.status)) {
        endSession(e.status === 403 ? 403 : undefined);
      } else {
        setState('unavailable');
      }
    }
  }

  useEffect(() => {
    const expired = (event: Event) => endSession((event as CustomEvent<number>).detail);
    window.addEventListener('geo-session-ended', expired);
    void check();
    return () => window.removeEventListener('geo-session-ended', expired);
  }, []);

  // 从官网后台退出后再切回旧标签，也要收起之前的检测数据。
  useEffect(() => {
    if (state !== 'ready') return;
    const controller = new AbortController();
    async function recheck() {
      if (document.hidden) return;
      try {
        await call('session', 'GET', undefined, controller.signal);
      } catch (e) {
        if (!controller.signal.aborted && e instanceof RequestError && [401, 403].includes(e.status)) {
          endSession(e.status);
        }
      }
    }
    document.addEventListener('visibilitychange', recheck);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [state]);

  async function authenticate(credentials?: Credentials) {
    setBusy(true);
    setError('');
    try {
      if (credentials) {
        await api('session', 'POST', credentials);
        await check();
      } else {
        await api('session', 'DELETE');
        endSession();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作未完成，请稍后再试。');
    } finally {
      setBusy(false);
    }
  }

  if (state === 'loading') return <Spin fullscreen />;
  if (state === 'unavailable') return <Alert type="warning" showIcon title="暂时无法打开工作台。"
    action={<Button onClick={() => void check()}>重新加载</Button>} />;
  if (state === 'login') return <>
    <link rel="stylesheet" href={loginStyle} />
    <Login geo login={authenticate} busy={busy} error={error} activation={null} />
  </>;

  return (
    <div className="geo">
      <aside>
        <div className="identity"><RadarChartOutlined />官网工作台</div>
        <nav aria-label="官网工作台">
          <small>数据分析</small>
          {analysis.map(navLink)}
          <small>内容管理</small>
          {navLink(writing)}
          {navLink(publication)}
          <a href="/"><HomeOutlined />返回官网</a>
          <Button type="text" loading={busy} icon={<LogoutOutlined />} onClick={() => void authenticate()}>退出</Button>
        </nav>
      </aside>
      <main>
        {error && <Alert type="error" showIcon title={error} />}
        <Suspense fallback={<Skeleton active />}><current.Page /></Suspense>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={{ token: { colorPrimary: '#3864fa', borderRadius: 8, controlHeight: 36 } }}>
    <Workbench />
  </ConfigProvider>
);
