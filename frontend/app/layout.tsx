import type { ReactNode } from "react";
import "./globals.css";

export const dynamic = "force-dynamic";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <header className="masthead">
          <span className="sprout" aria-hidden="true" />
          {process.env.SITE_NAME || "示范幼儿园"}
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
