/// <reference types="next/image-types/global" />

import Image from "next/image";
import Bulletin from "./bulletin";
import garden from "./garden.webp";

function Questions() {
  return (
    <section id="questions" aria-labelledby="question-title">
      <h2 id="question-title">入园问答</h2>
      <details>
        <summary>在哪里查看招生时间和对象？</summary>
        <p>请查看当年的<a href="/admissions">招生简章</a>，核对适用学年、报名日期和出生日期范围。演示内容不作为报名依据。</p>
      </details>
      <details>
        <summary>报名需要准备哪些材料？</summary>
        <p>请以园方正式公布的材料清单为准。清单公布前，可以先记下想向老师确认的问题，例如是否需要原件、何时提交。</p>
      </details>
      <details>
        <summary>可以在网站上直接报名吗？</summary>
        <p>目前网站只提供信息查阅，不接受在线报名。请按园方正式通知中的方式报名。</p>
      </details>
    </section>
  );
}

export default function Home() {
  return (
    <>
      <section className="hero" aria-label="欢迎来到幼儿园">
        <Image src={garden} alt="" preload unoptimized />
        <div className="hero-copy">
          <p>让好奇心<br /><span>慢慢发芽</span></p>
          <a href="/admissions">查看招生简章 <span aria-hidden="true">→</span></a>
        </div>
      </section>
      <div className="wrap columns">
        <Bulletin preview />
        <Questions />
      </div>
    </>
  );
}
