/// <reference types="next/image-types/global" />
import Image from 'next/image';
import type { ReactNode } from 'react';
import type { Admissions, Home } from '../../shared/site';
import Navigation from './navigation';

function picture(id: string, preview: boolean) {
  return `/api/${preview ? 'admin/' : ''}images/${encodeURIComponent(id)}`;
}

type SiteProps = {
  home: Home | null;
  detail?: boolean;
  preview?: boolean;
  children: ReactNode;
};

export function Site({ home, detail = false, preview = false, children }: SiteProps) {
  const name = home?.name || '幼儿园';
  const logo = home?.logo ?? 'default';
  return (
    <>
      <a className="skip-link" href="#main">跳至正文</a>
      <header className="wrap masthead">
        <a href="/" className="brand">
          {logo !== 'none' && <Image className="sprout" src={logo === 'default' ? '/icon.svg' : picture(logo, preview)}
            alt="" width={56} height={54} unoptimized />}
          {name}
        </a>
        <Navigation home={home} detail={detail} />
        {home?.badge && <span className="preview-tag">{home.badge}</span>}
      </header>
      <main id="main">{detail ? (
        <div className="reading">
          <nav className="crumbs" aria-label="当前位置">
            <a href="/">{home?.navHome || '首页'}</a><span aria-hidden="true">/</span>{home?.navAdmissions || '招生简章'}
          </nav>
          {children}
          <div className="reading-links">
            <a href="/">← 返回{home?.navHome || '首页'}</a>
            {!!home?.questions.length && <a href="/#questions">{home.navQuestions} →</a>}
          </div>
        </div>
      ) : (
        <>
          {home ? <Hero home={home} preview={preview} /> :
            <p className="wrap unavailable">首页暂时无法加载，请稍后<a href="/">重试</a>。</p>}
          <div className={`wrap columns${home?.questions.length ? '' : ' single'}${home?.faqFirst ? ' reversed' : ''}`}>
            {children}
            {!!home?.questions.length && <Questions home={home} />}
          </div>
        </>
      )}</main>
      <footer>
        <div className="wrap foot">
          <strong>{name}</strong>
          {home?.footer && <span>{home.footer}</span>}
          <a href="#top">返回顶部 ↑</a>
        </div>
      </footer>
    </>
  );
}

function Hero({ home, preview }: { home: Home; preview: boolean }) {
  const mode = home.hero === 'default' ? 'illustration' : home.hero === 'none' ? 'plain' : 'photo';
  return (
    <section className={`hero ${mode}`} aria-label={home.name}>
      {mode === 'illustration' && <Image src="/garden.webp" width={2098} height={749} alt={home.heroAlt} preload unoptimized />}
      {mode === 'photo' && <Image src={picture(home.hero, preview)} width={2100} height={750} unoptimized
        style={{ objectPosition: `center ${home.position}` }} alt={home.heroAlt} preload />}
      <div className="hero-copy">
        <p style={{ fontSize: `min(1em, ${36 / Math.max(1, home.headline.length, home.accent.length)}vw)` }}>
          {home.headline}{home.accent && <><br /><span>{home.accent}</span></>}
        </p>
        {home.action && <a href={home.target}>{home.action}<span aria-hidden="true">→</span></a>}
      </div>
    </section>
  );
}

function Questions({ home }: { home: Home }) {
  return (
    <section id="questions" aria-labelledby="question-title">
      <h2 id="question-title">{home.navQuestions}</h2>
      {home.questions.map(({ question, answer }, index) => (
        <details key={index}>
          <summary>{question}</summary>
          <p>{answer}</p>
        </details>
      ))}
    </section>
  );
}

export function BulletinView({ value, publishedAt, link }: {
  value: Admissions | null; publishedAt: string | null; link?: string;
}) {
  if (!value) return (
    <article className="notice">
      <h1>暂无公开内容</h1>
      <p>招生简章发布后，您可以在这里查看。</p>
    </article>
  );
  return (
    <article className={link ? 'notice excerpt' : 'notice'}>
      <h1>{value.title}</h1>
      {publishedAt ? (
        <time dateTime={publishedAt}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <path d="M3 10h18M8 3v4m8-4v4" strokeLinecap="round" />
          </svg>
          发布于 {new Date(publishedAt).toLocaleDateString('zh-CN', { dateStyle: 'long', timeZone: 'Asia/Shanghai' })}
        </time>
      ) : <time>草稿预览</time>}
      <div className="paragraphs">
        {(link ? value.paragraphs.slice(0, 2) : value.paragraphs).map((p, i) => <p key={i}>{p}</p>)}
      </div>
      {link && <a className="read-link" href="/admissions">{link}<span aria-hidden="true">→</span></a>}
    </article>
  );
}
