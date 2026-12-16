import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Segmented, Tooltip } from 'antd';
import { DesktopOutlined, MobileOutlined, ExpandOutlined, CompressOutlined } from '@ant-design/icons';
import type { SitePreview, PageKey } from '../../shared/site';

export default function Preview({ data }: { data: SitePreview }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 850px)').matches);
  const [large, setLarge] = useState(false);
  const [section, setSection] = useState(data.section);
  const [ready, setReady] = useState(false);
  const sourceWidth = mobile ? 390 : 1216;
  const scale = Math.min(1, width / sourceWidth);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(viewport.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setSection(data.section);
    frame.current?.contentWindow?.scrollTo(0, 0);
  }, [data.section]);

  const send = useCallback(() => {
    frame.current?.contentWindow?.postMessage({ type: 'site-preview', value: { ...data, section } }, location.origin);
  }, [data, section]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'site-ready') { setReady(true); send(); }
      if (event.data?.type === 'site-link') {
        const link: string = event.data.href;
        if (!link.startsWith('/')) return;
        const [part, hash] = link.split('#');
        const key = (part.slice(1) || 'home') as PageKey;
        if (key !== 'home' && key !== 'admissions' && !Object.hasOwn(data.book.pages, key)) return;
        setSection(key);
        const w = frame.current?.contentWindow;
        w?.scrollTo(0, 0);
        if (hash) requestAnimationFrame(() => requestAnimationFrame(() =>
          w?.document.getElementById(hash)?.scrollIntoView()));
      }
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setLarge(false); };
    window.addEventListener('message', receive);
    window.addEventListener('keydown', escape);
    send();
    return () => {
      window.removeEventListener('message', receive);
      window.removeEventListener('keydown', escape);
    };
  }, [send]);

  return (
    <section className={`preview${large ? ' expanded' : ''}`}>
      <div className="preview-head line">
        <b>效果预览</b>
        <div className="preview-actions line">
          <Segmented size="small" value={mobile ? '手机' : '电脑'} onChange={v => setMobile(v === '手机')}
            options={[{ value: '电脑', label: '电脑', icon: <DesktopOutlined /> },
              { value: '手机', label: '手机', icon: <MobileOutlined /> }]} />
          <Tooltip title={large ? '退出大图' : '放大预览'}>
            <Button type="text" aria-label={large ? '退出大图' : '放大预览'} onClick={() => setLarge(!large)}
              icon={large ? <CompressOutlined /> : <ExpandOutlined />} />
          </Tooltip>
        </div>
      </div>
      <div className="viewport" ref={viewport}>
        <div className="paper" style={{ width: sourceWidth * scale }}>
          <iframe ref={frame} title="官网草稿预览" src="/preview" onLoad={send}
            style={{ width: sourceWidth, height: scale ? `${100 / scale}%` : '100%', transform: `scale(${scale})` }} />
        </div>
      </div>
      <div className="preview-foot line">
        <span>{ready ? '预览包含各页草稿，每页分别发布。' : '正在载入官网排版…'}</span>
        <Button type="link" size="small" onClick={() => {
          setSection(section === 'home' ? (data.section === 'home' ? 'admissions' : data.section) : 'home');
          frame.current?.contentWindow?.scrollTo(0, 0);
        }}>{section === 'home' ? (data.section === 'home' ? '看招生详情' : '查看本栏') : '返回首页'}</Button>
      </div>
    </section>
  );
}
