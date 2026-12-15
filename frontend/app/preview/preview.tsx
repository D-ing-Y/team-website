'use client';

import { useEffect, useState } from 'react';
import type { SitePreview } from '../../../shared/site';
import { Site, BulletinView } from '../site';

// 空壳页不请求任何草稿。数据只由同源管理页送入，刷新和分享 URL 不携带预览内容。
export default function DraftPreview() {
  const [data, setData] = useState<SitePreview>();
  useEffect(() => {
    if (window.parent === window) return;
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== 'site-preview') return;
      setData(event.data.value);
    }
    function navigate(event: MouseEvent) {
      const a = (event.target as Element).closest('a');
      if (!a) return;
      event.preventDefault();
      window.parent.postMessage({ type: 'site-link', href: a.getAttribute('href') }, location.origin);
    }
    window.addEventListener('message', receive);
    document.addEventListener('click', navigate);
    window.parent.postMessage({ type: 'site-ready' }, location.origin);
    return () => {
      window.removeEventListener('message', receive);
      document.removeEventListener('click', navigate);
    };
  }, []);
  if (!data) return <p className="wrap unavailable">请在官网工作台中预览。</p>;
  const detail = data.section === 'admissions';
  return (
    <Site home={data.home} detail={detail} preview>
      <BulletinView value={data.admissions} publishedAt={data.publishedAt}
        link={detail ? undefined : data.home.readMore || '阅读全文'} />
    </Site>
  );
}
