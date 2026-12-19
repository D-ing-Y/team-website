import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, App as AntApp, Button, ConfigProvider, Drawer, Empty, Input, Modal, Select, Spin, Tooltip } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import {
  CheckOutlined, CloudUploadOutlined, EditOutlined, HistoryOutlined, LogoutOutlined, PictureOutlined,
  ReloadOutlined, SaveOutlined, UserOutlined,
} from '@ant-design/icons';
import type { Admissions, Asset, Home, InfoKey, PageKey, SiteDocument, SitePreview, Workspace } from '../../shared/site';
import { api, picture, RequestError, time, useWorkspaceSession } from './api';
import { HomeFields, type Slot } from './fields';
import GuideFields from './guide';
import Library from './library';
import Login, { PublicLink, invitation, type Credentials } from './login';
import WorkspaceSwitch from './WorkspaceSwitch';
import Accounts from './accounts';
import Preview from './preview';
import './style.css';

const sections: InfoKey[] = ['about','programs','team','campus','day','visit','admissions'];
const changed = (first: unknown, second: unknown) => JSON.stringify(first) !== JSON.stringify(second);

function Workbench({ initial, exit }: { initial: Workspace; exit: () => void }) {
  const { message, modal } = AntApp.useApp();
  const [store, setStore] = useState(initial);
  const [home, setHome] = useState(initial.home.value);
  const [drafts, setDrafts] = useState(() => Object.fromEntries(sections.map(k=>[k,initial[k].value])) as Record<InfoKey,Admissions>);
  const [page, setPage] = useState<PageKey>('home');
  const [library, setLibrary] = useState<Slot | 'all' | { choose: (image: Asset) => void }>();
  const [history, setHistory] = useState(false);
  const [view, setView] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [password, setPassword] = useState('');
  const [accounts, setAccounts] = useState(false);
  const doc = store[page];
  const dirty = { home: changed(store.home.value, home), ...Object.fromEntries(sections.map(k=>[k,changed(store[k].value,drafts[k])])) } as Record<PageKey,boolean>;
  const anyChanges = Object.values(dirty).some(Boolean);
  const draft = doc.version > 0 && doc.version !== doc.live;
  const name = page === 'home' ? '首页' : store.schema[page].name;
  const status = doc.unavailable ? '暂停编辑' : dirty[page] ? '未保存' : draft ? '已存草稿' : doc.live ? '已发布' : '起始内容';
  const hidden = page !== 'home' && drafts[page].guide?.visible === false;
  const contentKey = page !== 'home' && page !== 'admissions' ? page : undefined;
  const saved = doc.history[0];
  const missing = (slot: Slot) => home[slot] !== 'none' && !picture(home[slot], slot, store.images);
  const preview: SitePreview = {
    home: { ...home, logo: missing('logo') ? 'none' : home.logo, hero: missing('hero') ? 'none' : home.hero },
    admissions: store.admissions.version || dirty.admissions ? drafts.admissions : null,
    publishedAt: dirty.admissions ? null : store.admissions.history[0]?.publishedAt ?? null,
    section: page,
    book: { schema: store.schema, pages: {} },
  };
  for (const key of sections) {
    const data = drafts[key];
    const guide = data.guide;
    if (!guide?.visible || (!guide.items.length && !data.paragraphs.length && key !== page)) continue;
    preview.book.pages[key] = {
      ...data, updated: dirty[key] ? null : store[key].history[0]?.publishedAt ?? null,
      guide: { ...guide, items: guide.items.map(item =>
        item.image.length === 36 && !picture(item.image, 'hero', store.images) ? { ...item, image: 'none' } : item) },
    };
  }
  function changePage(next: PageKey) {
    setPage(next); setError(''); setView(false);
  }

  useEffect(() => {
    if (!anyChanges) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [anyChanges]);

  useWorkspaceSession(!expired, status => {
    if (anyChanges && status === 401) setExpired(true);
    else exit();
  });

  function fail(e: unknown) {
    if (e instanceof RequestError && e.status === 401) { setExpired(true); return; }
    setError(e instanceof Error ? e.message : '操作未完成，请稍后重试。');
  }
  async function run(action: () => Promise<void>) {
    setError(''); setBusy(true);
    try { await action(); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  function confirmIf(needed: boolean, title: string, action: () => void) {
    if (!needed) { action(); return; }
    modal.confirm({ title, okText: '继续', cancelText: '取消', onOk: action });
  }
  function update(value: Home | Admissions) {
    if ('paragraphs' in value) setDrafts(old => ({ ...old, [page]: value }));
    else setHome(value);
  }
  function reload() {
    confirmIf(dirty[page], `重新读取会放弃「${name}」未保存的修改。继续吗？`, () => void run(async () => {
      const fresh = await api<Workspace>('workspace');
      setStore(old => ({ ...old, [page]: fresh[page], images: fresh.images }));
      update(fresh[page].value);
      void message.success('已重新读取' + name);
    }));
  }
  function save(publish: boolean) {
    return run(async () => {
      const result = await api<SiteDocument<Home | Admissions>>('pages/' + page, 'PUT', {
        base: doc.version, live: doc.live, publish, value: page === 'home' ? home : drafts[page],
      });
      setStore(old => ({ ...old, [page]: result }));
      update(result.value);
      void message.success(!publish ? '草稿已保存，官网未改变。' : hidden ? name + '已从官网隐藏。' : name + '已发布，可在官网查看。');
    });
  }
  function publishPage() {
    modal.confirm({
      title: hidden ? `确认隐藏${name}？` : `确认发布${name}？`,
      content: <>
        <p>{hidden ? '本页将从官网、导航和首页隐藏，内容仍保留在工作台。' : '本页将保存并立即公开，其他栏目的草稿保持不变。'}</p>
        <p>请确认「{page === 'home' ? home.name : drafts[page].title}」的演示标记、图文与授权均已核对。</p>
      </>,
      okText: hidden ? '确认隐藏' : '确认发布', cancelText: '再检查一下', onOk: () => save(true),
    });
  }

  return (
    <div className={'workspace' + (view ? ' show-preview' : '')}>
      <header className="topbar line">
        <WorkspaceSwitch disabled={busy} />
        <nav className="page-tabs line" aria-label="内容类型">
          <button type="button" disabled={busy} aria-pressed={page === 'home'} onClick={()=>changePage('home')}>
            首页{dirty.home && <i aria-label="未保存" />}</button>
          <Select className="section-picker" aria-label="园所栏目" placeholder="园所栏目" value={contentKey}
            onChange={changePage} disabled={busy} popupMatchSelectWidth={215}
            options={sections.filter(k=>k!=='admissions').map(k=>({ value:k, label:store.schema[k].name + (dirty[k]?' *':'') }))}/>
          <button type="button" disabled={busy} aria-pressed={page==='admissions'} onClick={()=>changePage('admissions')}>
            招生简章{dirty.admissions && <i aria-label="未保存"/>}</button>
          <button type="button" disabled={busy} onClick={() => setLibrary('all')}><PictureOutlined /> 图片库</button>
        </nav>
        <div className="account line">
          <PublicLink />
          <Button type="text" className="account-button" icon={<UserOutlined />} disabled={busy}
            onClick={() => setAccounts(true)}>{store.canManageAccounts ? '账号管理' : '我的账号'}</Button>
          <Button type="text" disabled={busy} icon={<LogoutOutlined />} onClick={() =>
            confirmIf(anyChanges, '退出将放弃所有未保存的修改。继续吗？', () => void run(async () => {
              await api('session', 'DELETE'); exit();
            }))}>退出</Button>
        </div>
      </header>
      <div className="tool-row line">
        <div className="line doc-name">
          <h1>{name}编辑</h1><span className={`state${dirty[page] || draft ? ' pending' : ''}`}>{status}</span>
          {saved && <span className="saved">第 {doc.version} 版 · {time(saved.createdAt)}</span>}
        </div>
        <div className="line actions">
          <Tooltip title="重新读取当前页"><Button type="text" aria-label="重新读取当前页" disabled={busy}
            onClick={reload} icon={<ReloadOutlined />} /></Tooltip>
          <Button type="text" disabled={busy || !!doc.unavailable} icon={<HistoryOutlined />} onClick={() => setHistory(true)}>版本记录</Button>
          <Button className="mobile-toggle" disabled={!!doc.unavailable} onClick={() => setView(!view)}>{view ? '编辑' : '预览'}</Button>
          <Button icon={<SaveOutlined />} loading={busy} disabled={!!doc.unavailable || !dirty[page]} onClick={() => void save(false)}>保存草稿</Button>
          <Button type="primary" icon={<CloudUploadOutlined />} disabled={!!doc.unavailable || (!dirty[page] && !draft && !!doc.version)}
            loading={busy} onClick={publishPage}>{hidden?'隐藏':'发布'}{name}</Button>
        </div>
      </div>
      {store.temporaryUntil && <Alert className="error" type="warning" showIcon
        title={`临时密码仅限当前网络，有效至北京时间 ${time(store.temporaryUntil)}。`}
        action={<Button size="small" disabled={busy} onClick={() => setAccounts(true)}>修改密码</Button>} />}
      {error && <Alert className="error" type="error" showIcon title={error} closable={{ onClose: () => setError('') }} />}
      {doc.unavailable ? <Alert className="error" type="warning" showIcon title={name + ' · ' + doc.unavailable} /> :
      <main className="studio">
        <section className="editor" inert={busy} aria-label="内容编辑">
          {page !== 'home' ? <GuideFields key={page} page={page} value={drafts[page]} schema={store.schema}
            set={update} images={store.images} choose={choose => setLibrary({choose})} /> :
            <HomeFields home={home} images={store.images} choose={setLibrary}
              set={change => setHome(old => ({ ...old, ...change }))} />}
        </section>
        <Preview data={preview} />
      </main>}
      {accounts && <Accounts username={store.username} owner={store.canManageAccounts}
        temporary={!!store.temporaryUntil} passwordChanged={() => setStore(old => ({ ...old, temporaryUntil: null }))}
        close={() => setAccounts(false)} expired={() => {
        setAccounts(false); setExpired(true);
      }} />}
      {library && <Library slot={typeof library === 'object' ? 'entry' : library} images={store.images} update={images => setStore(old => ({ ...old, images }))}
        close={() => setLibrary(undefined)} fail={fail} choose={image => {
          if (typeof library === 'object') library.choose(image);
          if (library === 'hero') setHome({ ...home, hero: image.id, heroAlt: image.title });
          if (library === 'logo') setHome({ ...home, logo: image.id });
          setLibrary(undefined);
        }} />}
      <Drawer title={name + ' · 版本记录'} open={history} onClose={() => setHistory(false)}>
        <p className="hint">最近 20 个版本。载入旧稿后可先预览，发布时会生成新版本。</p>
        {!doc.history.length && <Empty description="还没有保存过版本" />}
        {doc.history.map(item => <article key={item.version} className="revision">
          <div className="line spread"><b>第 {item.version} 版</b>
            {doc.live === item.version ? <span className="state"><CheckOutlined /> 官网当前版</span> :
              <span>{item.publishedAt ? '曾发布' : '草稿'}</span>}
          </div>
          <p>{'name' in item.value ? item.value.name + ' · ' + item.value.headline + item.value.accent : item.value.title}</p>
          <div className="line spread"><span>{time(item.createdAt)} · {item.author}</span>
            <Button icon={<EditOutlined />} onClick={() => confirmIf(dirty[page], '载入将替换本页未保存的修改。继续吗？', () => {
              const old = item.value;
              update(page === 'admissions' && 'paragraphs' in old && !old.guide
                ? { ...old, guide: { visible: true, demo: old.title.includes('演示'), items: [] } } : old);
              setHistory(false); setError(''); void message.success('已载入编辑区，官网未改变。');
            })}>载入编辑</Button>
          </div>
        </article>)}
      </Drawer>
      <Modal title="登录已过期，重新登录后可继续编辑" open={expired} closable={false}
        mask={{ closable: false }} keyboard={false} confirmLoading={busy} okText="重新登录" cancelText="放弃并退出"
        onCancel={() => confirmIf(anyChanges, '放弃未保存的修改并退出吗？', exit)}
        onOk={async () => {
          setBusy(true);
          try {
            await api('session', 'POST', { username: store.username, password });
            setExpired(false); setPassword(''); void message.success('已登录，请重新执行刚才的操作。');
          } catch (e) { void message.error(e instanceof Error ? e.message : '登录失败'); }
          finally { setBusy(false); }
        }}>
        <p>当前账号为 {store.username}</p>
        <Input.Password placeholder="请输入密码" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
      </Modal>
    </div>
  );
}

function App() {
  const [activation, setActivation] = useState(invitation);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  async function load(credentials?: Credentials) {
    setBusy(true); setError('');
    try {
      if (credentials) {
        await api(credentials.token ? 'activate' : 'session', 'POST', credentials);
        setActivation(null);
      }
      setWorkspace(await api('workspace'));
    } catch (e) {
      if (credentials || !(e instanceof RequestError && e.status === 401)) {
        setError(e instanceof Error ? e.message : '暂时无法打开工作台。');
      }
    } finally { setLoading(false); setBusy(false); }
  }
  useEffect(() => {
    if (activation) setLoading(false);
    else void load();
    // 在同一标签粘贴完整邀请链接也要进入设置密码页。
    const openInvite = () => { if (location.hash.startsWith('#activate=')) location.reload(); };
    window.addEventListener('hashchange', openInvite);
    return () => window.removeEventListener('hashchange', openInvite);
  }, []);
  if (loading) return <div className="spinner"><Spin size="large" /></div>;
  if (!workspace) return <Login login={load} busy={busy} error={error} activation={activation} />;
  return <Workbench initial={workspace} exit={() => setWorkspace(undefined)} />;
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={{ token: {
    colorPrimary: '#20604a', borderRadius: 8, colorText: '#203830', colorBorder: '#d2dcd6',
    fontFamily: '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif', controlHeight: 36,
  } }}>
    <AntApp message={{ maxCount: 1, duration: 2 }}><App /></AntApp>
  </ConfigProvider>,
);
