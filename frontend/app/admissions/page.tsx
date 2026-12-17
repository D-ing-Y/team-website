import Bulletin, { getBulletin } from '../bulletin';
import { getHome, getGuide } from '../home';
import { Site } from '../site';

export async function generateMetadata() {
  const [home, page] = await Promise.all([getHome(), getBulletin().catch(() => null)]);
  return {
    title: page?.title || home?.navAdmissions || '招生简章',
    description: page?.body.blocks[0]?.text.slice(0, 180) || home?.description || undefined,
  };
}

export default async function Admissions() {
  const [home, book] = await Promise.all([getHome(), getGuide()]);
  return <Site home={home} detail book={book}><Bulletin book={book} /></Site>;
}
