import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, Badge, Button, ConfigProvider, Empty, Skeleton, Tag } from 'antd';
import { ExportOutlined, ReadOutlined, ReloadOutlined } from '@ant-design/icons';
import './style.css';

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

function App() {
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
    <>
      <header><div className="wrap"><ReadOutlined /> 官网工作台<Button style={{ marginLeft: 'auto' }} href="/admin/dashboard">数据总览</Button></div></header>
      <main className="wrap">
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
      </main>
    </>
  );
}

const dashboard = ['/admin/dashboard', '/admin/dashboard/'].includes(location.pathname);
const GeoPage = lazy(() => import('./geo/Dashboard'));
if (dashboard) document.title = '数据总览 · 官网工作台';

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={{ token: { colorPrimary: '#146557', borderRadius: 8 } }}>
    {dashboard ? <Suspense fallback={<Skeleton active />}><GeoPage /></Suspense> : <App />}
  </ConfigProvider>
);
