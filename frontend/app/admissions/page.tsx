import Bulletin, { getBulletin } from '../bulletin';
import { getHome } from '../home';
import { Site } from '../site';

export async function generateMetadata() {
  const [home, page] = await Promise.all([getHome(), getBulletin().catch(() => null)]);
  return {
    title: page?.title || home?.navAdmissions || '招生简章',
    description: page?.body.blocks[0]?.text.slice(0, 180) || home?.description || undefined,
  };
}

export default async function Admissions() {
  return <Site home={await getHome()} detail><Bulletin /></Site>;
}
