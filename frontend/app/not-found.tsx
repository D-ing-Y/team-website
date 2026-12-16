import { getHome, getGuide } from "./home";
import { Site } from "./site";

export default async function NotFound() {
  return (
    <Site home={await getHome()} book={await getGuide()} detail missing>
      <article className="notice">
        <h1>暂无公开内容</h1>
        <p>您访问的页面尚未发布或已下架。</p>
      </article>
    </Site>
  );
}
