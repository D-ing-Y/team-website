import Image from "next/image";
import type { ReactNode } from "react";
import Navigation from "./navigation";
import "./globals.css";

export const dynamic = "force-dynamic";

function siteName() {
  return process.env.SITE_NAME?.trim() || "示范幼儿园";
}

export function generateMetadata() {
  const name = siteName();
  return {
    title: { default: name, template: `%s｜${name}` },
    description: `查阅${name}的招生简章、发布时间和入园常见问题。`,
  };
}

export default function Layout({ children }: { children: ReactNode }) {
  const name = siteName();
  return (
    <html lang="zh-CN">
      <body id="top">
        <a className="skip-link" href="#main">跳至正文</a>
        <header className="wrap masthead">
          <a href="/" className="brand">
            <Image className="sprout" src="/icon.svg" alt="" width={56} height={54} unoptimized />
            {name}
          </a>
          <Navigation />
          <span className="preview-tag">网站演示</span>
        </header>
        <main id="main">{children}</main>
        <footer>
          <div className="wrap foot">
            <strong>{name}</strong>
            <span>本页为演示版本，插画为场景示意。招生信息以园方正式通知为准。</span>
            <a href="#top">返回顶部 ↑</a>
          </div>
        </footer>
      </body>
    </html>
  );
}
