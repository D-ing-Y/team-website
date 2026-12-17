import { notFound } from 'next/navigation';
import type { InfoKey } from '../../../shared/site';
import { getHome, getGuide } from '../home';
import { Site } from '../site';
import { Chapter } from '../guide';

type Props = { params: Promise<{ section: string }> };

export async function generateMetadata({ params }: Props) {
  const section = (await params).section as InfoKey;
  const book = await getGuide();
  const page = book?.pages[section];
  if (!page?.title) return { title: '园所资料' };
  return { title: page.title, description: page.paragraphs[0]?.slice(0, 180) || page.title,
    ...(page.guide?.demo ? { robots: { index: false, follow: false } } : {}) };
}

export default async function Section({ params }: Props) {
  const section = (await params).section as InfoKey;
  const [home, book] = await Promise.all([getHome(), getGuide()]);
  if (!book) return <Site home={home} detail>
    <p role="status">暂时无法读取园所资料，请稍后刷新。</p>
  </Site>;
  if (!Object.hasOwn(book.pages, section)) notFound();
  return <Site home={home} book={book} detail section={section}>
    <Chapter book={book} section={section} />
  </Site>;
}
