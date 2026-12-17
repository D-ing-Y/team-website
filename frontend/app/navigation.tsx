'use client';

import { useState } from 'react';
import type { Home } from '../../shared/site';

export default function Navigation({ home, links, current }: {
  home: Home | null; links: [string, string][]; current: string;
}) {
  const [open, setOpen] = useState(false);
  return <nav className="navigation" aria-label="主导航" onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}>
    <button type="button" className="menu-toggle" aria-expanded={open} aria-controls="menu"
      onClick={() => setOpen(!open)}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d={open ? 'M5 5L19 19M5 19L19 5' : 'M3 5H21M3 12H21M3 19H21'}/>
      </svg>{open ? '收起' : '菜单'}
    </button>
    <div id="menu" className={'menu' + (open ? ' open' : '')}>
      <a href="/" aria-current={current === '/' ? 'page' : undefined} onClick={() => setOpen(false)}>{home?.navHome || '首页'}</a>
      {links.map(([url, label]) => <a key={url} href={url} onClick={() => setOpen(false)}
        aria-current={current === url ? 'page' : undefined}>{label}</a>)}
    </div>
  </nav>;
}
