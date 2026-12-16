'use client';

import { useEffect, useState } from 'react';
import type { SitePreview } from '../../../shared/site';
import { Site, BulletinView } from '../site';
import { Chapter, AdmissionGroups } from '../guide';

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
      if (a.hash && a.getAttribute('href')?.startsWith('#')) {
        document.getElementById(a.hash.slice(1))?.scrollIntoView();
        return;
      }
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
  const { book, section } = data;
  if (section !== 'home' && section !== 'admissions') {
    return book.pages[section] ? <Site home={data.home} book={book} detail section={section} preview>
      <Chapter book={book} section={section} preview />
    </Site> : <p className="wrap unavailable">本栏已设为隐藏。开启「展示」后即可预览。</p>;
  }
  const detail = section === 'admissions';
  return (
    <Site home={data.home} book={book} detail={detail} preview>
      <BulletinView value={data.admissions} publishedAt={data.publishedAt}
        link={detail ? undefined : data.home.readMore || '阅读全文'} />
      {detail && <AdmissionGroups book={book} preview/>}
    </Site>
  );
}
