import Bulletin from './bulletin';
import { getHome } from './home';
import { Site } from './site';

export default async function Home() {
  const home = await getHome();
  return <Site home={home}><Bulletin link={home?.readMore || '阅读全文'} /></Site>;
}
