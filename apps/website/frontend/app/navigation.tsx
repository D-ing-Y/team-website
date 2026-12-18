"use client";

import { usePathname } from "next/navigation";

export default function Navigation() {
  const path = usePathname();
  return (
    <nav className="navigation" aria-label="主导航">
      <a href="/" aria-current={path === "/" ? "page" : undefined}>首页</a>
      <a href="/admissions" aria-current={path === "/admissions" ? "page" : undefined}>招生简章</a>
      <a href="/#questions">入园问答</a>
    </nav>
  );
}
