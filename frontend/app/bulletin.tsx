import { notFound } from "next/navigation";

type Bulletin = {
  path: string;
  title: string;
  publishedAt: string;
  body: { blocks: { type: "paragraph"; text: string }[] };
};

async function getBulletin(): Promise<Bulletin | null> {
  const url = new URL("/api/pages", process.env.INTERNAL_API_URL || "http://backend:3000");
  url.searchParams.set("path", "/admissions");
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Pages API returned ${response.status}`);

  const page: Bulletin = await response.json();
  if (
    page.path !== "/admissions" ||
    typeof page.title !== "string" || !page.title.trim() ||
    !Number.isFinite(Date.parse(page.publishedAt)) ||
    !Array.isArray(page.body?.blocks) ||
    !page.body.blocks.every(block => block.type === "paragraph" && typeof block.text === "string")
  ) {
    throw new Error("Invalid admissions page response");
  }
  return page;
}

export default async function Bulletin({ preview = false }: { preview?: boolean }) {
  let page;
  try {
    page = await getBulletin();
  } catch (error) {
    console.error("Unable to fetch admissions page", error);
    return (
      <article className="notice">
        <h1>招生简章暂时无法加载</h1>
        <p>请稍后再试，或<a href="/admissions">重新加载招生简章</a>。</p>
      </article>
    );
  }

  if (!page) {
    if (!preview) notFound();
    return (
      <article className="notice">
        <h1>暂无公开内容</h1>
        <p>招生简章发布后，您可以在这里查看。</p>
      </article>
    );
  }

  const date = new Date(page.publishedAt).toLocaleDateString("zh-CN", {
    dateStyle: "long",
    timeZone: "Asia/Shanghai",
  });
  const blocks = preview ? page.body.blocks.slice(0, 2) : page.body.blocks;

  return (
    <article className={preview ? "notice excerpt" : "notice"}>
      <h1>{page.title}</h1>
      <time dateTime={page.publishedAt}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M3 10h18M8 3v4m8-4v4" strokeLinecap="round" />
        </svg>
        发布于 {date}
      </time>
      <div className="paragraphs">
        {blocks.map((block, index) => <p key={index}>{block.text}</p>)}
      </div>
      {preview && <a className="read-link" href="/admissions">阅读全文<span aria-hidden="true">→</span></a>}
    </article>
  );
}
