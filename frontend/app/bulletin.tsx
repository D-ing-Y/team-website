import { notFound } from "next/navigation";
import { cache } from "react";
import { BulletinView } from "./site";
import { AdmissionGroups } from "./guide";
import type { GuideBook } from "../../shared/site";

type Bulletin = {
  path: string;
  title: string;
  publishedAt: string;
  body: { blocks: { type: "paragraph"; text: string }[] };
};

export const getBulletin = cache(async (): Promise<Bulletin | null> => {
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
});

export default async function Bulletin({ link, book }: { link?: string; book?: GuideBook | null }) {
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

  if (!page && !link) notFound();
  const details = book?.pages.admissions;
  const sameVersion = page && details?.updated === page.publishedAt;
  return (
    <><BulletinView
      value={page ? (sameVersion ? details! : { title: page.title, paragraphs: page.body.blocks.map(block => block.text) }) : null}
      publishedAt={page?.publishedAt ?? null}
      link={link}
    />
    {!link && book && sameVersion && <AdmissionGroups book={book} />}</>
  );
}
