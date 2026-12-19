import Bulletin from './bulletin';
import { getHome, getGuide } from './home';
import { Site } from './site';
import { ActivityHighlights } from './activities/feed';

export default async function Home() {
  const [home, book] = await Promise.all([getHome(), getGuide()]);
  return <Site home={home} book={book} activities={<ActivityHighlights/>}><Bulletin book={book} link={home?.readMore || '阅读全文'} /></Site>;
}
