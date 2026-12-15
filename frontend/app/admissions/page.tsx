import Bulletin from "../bulletin";

export const metadata = {
  title: "招生简章",
  description: "查看幼儿园当前发布的招生简章和发布时间。",
};

export default function Admissions() {
  return (
    <div className="reading">
      <nav className="crumbs" aria-label="当前位置">
        <a href="/">首页</a><span aria-hidden="true">/</span>招生简章
      </nav>
      <Bulletin />
      <div className="reading-links">
        <a href="/">← 返回首页</a>
        <a href="/#questions">入园问答 →</a>
      </div>
    </div>
  );
}
