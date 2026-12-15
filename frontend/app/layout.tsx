import type { ReactNode } from 'react';
import { getHome, fallbackName } from './home';
import './globals.css';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const home = await getHome();
  const name = home?.name ?? fallbackName();
  return {
    title: { default: name, template: `%s｜${name}` },
    description: home?.description || undefined,
  };
}

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="zh-CN"><body id="top">{children}</body></html>;
}
