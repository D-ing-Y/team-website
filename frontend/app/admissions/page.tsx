import { notFound } from "next/navigation";

export const metadata = { title: "招生简章" };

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
    typeof page.title !== "string" ||
    !Number.isFinite(Date.parse(page.publishedAt)) ||
    !Array.isArray(page.body?.blocks) ||
    !page.body.blocks.every(block => block.type === "paragraph" && typeof block.text === "string")
  ) {
    throw new Error("Invalid admissions page response");
  }
  return page;
}

export default async function Admissions() {
  let page;
  try {
    page = await getBulletin();
  } catch (error) {
    console.error("Unable to fetch admissions page", error);
    return (
      <article>
        <h1>招生简章暂时无法加载</h1>
        <p>请稍后刷新页面，或<a href="/admissions">重新加载招生简章</a>。</p>
      </article>
    );
  }
  if (!page) notFound();

  const date = new Date(page.publishedAt).toLocaleDateString("zh-CN", {
    dateStyle: "long",
    timeZone: "Asia/Shanghai",
  });
  return (
    <article>
      <h1>{page.title}</h1>
      <time dateTime={page.publishedAt}>发布于 {date}</time>
      {page.body.blocks.map((block, index) => <p key={index}>{block.text}</p>)}
    </article>
  );
}
