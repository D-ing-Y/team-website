import { cache } from 'react';
import type { StoryFeed, PublicStory } from '../../../shared/site';
import './stories.css';

export const categoryNames = { review:'活动回顾',notice:'活动预告',insight:'教育随笔' };

async function get<T>(path: string):Promise<T | null | undefined> {
  try {
    const url=new URL('/api/activities'+path, process.env.INTERNAL_API_URL || 'http://backend:3000');
    const res=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(res.status===404)return null;
    return res.ok ? await res.json() as T : undefined;
  } catch { return undefined; }
}
export const getActivity=cache(async(id:string)=>/^[0-9a-f-]{36}$/.test(id)?get<PublicStory>('/'+id):null);
export const getFeed=cache((query:string)=>get<StoryFeed>(query));

export function Published({story}:{story:PublicStory}) {
  return <div className="story-stamp">{categoryNames[story.category]}
    <time dateTime={story.published}>发布于 {new Date(story.published).toLocaleDateString('zh-CN',
      {timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric'})}</time></div>;
}

export function Stories({items}:{items:PublicStory[]}) {
  return <div className="story-links">{items.map(story=>
    <a key={story.id} href={'/activities/'+story.id}>
      {story.photos[0] && <img loading="lazy" alt={story.photos[0].alt} src={'/api/images/'+story.photos[0].id}/>}
      <div><Published story={story}/><h3>{story.title}</h3><p>{story.summary}</p></div>
      <span aria-hidden="true">↗</span>
    </a>)}</div>;
}

// 无发布内容或动态服务暂不可用时，原有首页布局保持不变。
export async function ActivityHighlights() {
  const feed=await getFeed('');
  if(!feed?.articles.length)return null;
  return <section className="wrap story-highlights">
    <div><h2>园所动态</h2><a href="/activities">查看全部动态 ↗</a></div>
    <Stories items={feed.articles.slice(0,3)}/>
  </section>;
}
