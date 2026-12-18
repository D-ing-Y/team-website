import { notFound } from 'next/navigation';
import { Site } from '../../site';
import { getGuide,getHome } from '../../home';
import { getActivity,Published } from '../feed';

type Props = {params:Promise<{id:string}>};
export async function generateMetadata({params}:Props) {
  const data=await getActivity((await params).id);
  return data ? { title:data.title,description:data.summary,
    openGraph:{ type:'article',title:data.title,description:data.summary,publishedTime:data.published } } :
    {title:'园所动态', robots:{index:false}};
}
export default async function Activity({params}:Props) {
  const [home,book,story]=await Promise.all([getHome(),getGuide(),getActivity((await params).id)]);
  if (story===null) notFound();
  return <Site home={home} book={book} article detail>
    {story ? <article className="school-story">
      <Published story={story}/><h1>{story.title}</h1>
      <p className="story-intro">{story.summary}</p>
      {story.body.split(/\n\s*\n/).map((p,i)=><div key={i}>
        <p>{p}</p>
        {story.photos.filter(image=>image.after===i+1).map(image=><figure key={image.id}>
          <img src={'/api/images/'+image.id} alt={image.alt} loading="lazy"/>
          {image.caption && <figcaption>{image.caption}</figcaption>}
        </figure>)}
      </div>)}
      <small>本文由园方审核发布，使用了人工智能辅助写作。</small>
    </article> : <p role="status">暂时无法读取文章，请稍后刷新。</p>}
  </Site>;
}
