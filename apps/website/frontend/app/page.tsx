import Bulletin from './bulletin';
import { getHome, getGuide } from './home';
import { Site } from './site';

export default async function Home() {
  const [home, book] = await Promise.all([getHome(), getGuide()]);
  return <Site home={home} book={book}><Bulletin book={book} link={home?.readMore || '阅读全文'} /></Site>;
}
