import type { ReactNode } from 'react';
import { getHome, getGuide, fallbackName } from './home';
import './globals.css';
import './guide.css';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const [home, book] = await Promise.all([getHome(), getGuide()]);
  const name = home?.name ?? fallbackName();
  const demo = !book || !home || home.badge.includes('演示') || Object.values(book.pages).some(p => p.guide?.demo);
  return {
    title: { default: name, template: `%s｜${name}` },
    description: home?.description || undefined,
    ...(demo ? { robots: { index: false, follow: false } } : {}),
  };
}

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="zh-CN"><body id="top">{children}</body></html>;
}
