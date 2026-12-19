import { Site } from '../site';
import { getGuide,getHome } from '../home';
import { categoryNames, getFeed, Stories } from './feed';

export const metadata = {title:'园所动态'};
type Props={searchParams:Promise<{category?:string;page?:string}>};
export default async function Activities({searchParams}:Props) {
  const params=await searchParams;
  const category=typeof params.category==='string' && Object.hasOwn(categoryNames,params.category) ? params.category:'';
  const page=/^[1-9]\d{0,4}$/.test(params.page||'') ? Number(params.page):1;
  const query=(n:number)=>'?page='+n+(category?'&category='+category:'');
  const [home,book,feed]=await Promise.all([getHome(),getGuide(),getFeed(query(page))]);
  return <Site home={home} book={book} article detail>
    <h1>园所动态</h1>
    <nav className="story-filter" aria-label="动态分类">
      {[['','全部'],...Object.entries(categoryNames)].map(([k,label])=>
        <a key={k} aria-current={k===category?'page':undefined} href={'/activities'+(k?'?category='+k:'')}>{label}</a>)}
    </nav>
    {!feed?<p>暂时无法加载动态，请稍后刷新。</p>:!feed.articles.length?<p>暂时没有公开的文章。</p>:
      <Stories items={feed.articles}/>}
    <div className="story-filter">{page>1 && <a href={query(page-1)}>上一页</a>}{feed?.more && <a href={query(page+1)}>下一页</a>}</div>
  </Site>;
}
