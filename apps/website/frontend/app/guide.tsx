import type { Admissions, Group, GuideBook, GuideItem, InfoKey } from '../../shared/site';

type Props = { book: GuideBook; preview?: boolean };
const rows = (page: Admissions, kind: string) => page.guide?.items.filter(i => i.kind === kind) ?? [];
const samples = ['creative-hands', 'learning-blocks', 'hero-classroom'];

function Photo({ item, preview, qr = false }: { item?: GuideItem; preview?: boolean; qr?: boolean }) {
  if (!item || item.image === 'none') return null;
  const sample = samples.includes(item.image);
  const src = sample ? '/examples/' + item.image + '.jpg' : '/api/' + (preview ? 'admin/' : '') + 'images/' + encodeURIComponent(item.image);
  return <figure className={'school-photo' + (qr ? ' qr' : '')}>
    <img src={src} alt={item.alt || item.values.name || ''} loading="lazy" />
    {sample && <figcaption>场景示意</figcaption>}
  </figure>;
}

function Twig() {
  return <svg className="twig" viewBox="0 0 105 99" fill="none" aria-hidden="true">
    <path d="M5 94Q26 72 49 48T93 12" stroke="#628644" strokeWidth="3" strokeLinecap="round" />
    <path d="M25 75Q-1 59 8 24Q38 33 25 75M49 49Q28 28 45 3Q65 19 49 49" fill="#7d9b4e"/>
    <path d="M24 76Q53 51 81 72Q51 95 24 76M60 38Q81 20 104 35Q90 50 60 38" fill="#95ad57"/>
    <path d="M72 26Q78 3 100 4Q96 26 72 26" fill="#df9827"/>
  </svg>;
}

// 课程示意图由本地矢量图形绘制，取代五个重复的图库缩略图。
function Material({ name }: { name: string }) {
  const index = ['日常生活', '感官', '语言', '数学', '文化'].findIndex(label => name?.includes(label));
  const ink = '#294f40';
  return <svg className="material" aria-hidden="true" viewBox="0 0 100 75" strokeLinejoin="round" strokeLinecap="round">
    <ellipse cx="50" cy="67" rx="40" ry="4" fill="#254831" opacity=".08" />
    {[
      <g key="water" stroke={ink} strokeWidth="2.2">
        <path d="M66 27Q87 18 86 37T65 52" fill="none" strokeWidth="5" />
        <path d="M16 27L31 42Q30 66 43 66H63Q76 65 69 29L65 19L34 19Z" fill="#e7a542"/>
        <path d="M16 27L33 25L65 24L63 17L30 18Z" fill="#fff1bd"/>
        <path d="M12 41Q5 51 12 52Q20 52 12 41" fill="#589fbd"/>
        <path d="M39 34V53" stroke="#ffefba" strokeWidth="4"/>
      </g>,
      <g key="tower" stroke="#985440" strokeWidth="1.7">
        {[0,1,2,3,4].map(i => <path key={i} d={`M${17+i*6} ${55-i*11}h${66-i*12}v11H${17+i*6}Z`} fill={['#cb6459','#db7767','#e58b7d','#f39e92','#fabeb1'][i]} />)}
      </g>,
      <g key="book" stroke={ink} strokeWidth="2.2">
        <path d="M9 21L48 30L91 21V64L50 69L9 64Z" fill="#5e9d7f"/>
        <path d="M14 13Q33 12 50 23Q67 12 86 13V56Q67 55 50 65Q33 55 14 56Z" fill="#fff9de"/>
        <path d="M50 23V63M22 28L41 32M22 36L41 40M59 33L78 28M59 42L78 37" fill="none"/>
      </g>,
      <g key="count" stroke={ink} strokeWidth="2">
        {[0,1,2].map(i => <g key={i}><path d={`M${25+i*25} 18V62`} strokeWidth="3"/>
          {Array.from({length:i+1},(_,j)=><ellipse key={j} cx={25+i*25} cy={54-j*12} rx="10" ry="6" fill={['#f3c14f','#e47f58','#78a690'][i]}/>)}</g>)}
        <rect x="9" y="60" width="82" height="8" rx="3" fill="#dfac72"/>
      </g>,
      <g key="nature" stroke={ink} strokeWidth="2.2">
        <path d="M49 55Q26 17 53 4Q74 18 49 55M42 56Q8 54 8 22Q37 17 42 56M53 55Q57 25 91 22Q85 54 53 55" fill="#84a969"/>
        <path d="M51 20L48 61L20 33M48 61L78 32" fill="none"/>
        <path d="M28 53H70L65 68H33Z" fill="#d98151"/>
      </g>,
    ][index] ?? <path d="M18 60Q30 19 76 12Q79 62 18 60M14 66L64 28" fill="#86a45c" stroke={ink} strokeWidth="2"/>}
  </svg>;
}

function More({ href, children }: { href: string; children: string }) {
  return <a className="guide-link" href={href}>{children}<span aria-hidden="true">↗</span></a>;
}

function Intro({ page }: { page: Admissions }) {
  return <>{page.paragraphs[0] && <p>{page.paragraphs[0]}</p>}</>;
}

function TimeLabel({ text, detail }: { text?: string; detail?: boolean }) {
  if (!text) return null;
  return <span className={detail ? 'clock' : undefined}>{text.split(/(\d{1,2}[:：]\d{2})/).map((part,i) =>
    i % 2 ? <bdi className="time-token" key={i}>{part}</bdi> : part)}</span>;
}

export function Overview({ book, preview }: Props) {
  const { about, programs, team, campus, day } = book.pages;
  const photo = about && rows(about, 'identity').find(i => i.image !== 'none');
  const others = [team, campus].filter(Boolean).length;
  const courses = programs ? rows(programs, 'domain') : [];
  return <div className="overview">
    {about && <section className={'welcome wrap' + (photo ? '' : ' no-art')}>
      {photo && <div className="framed"><Photo item={photo} preview={preview}/><Twig /></div>}
      <div>
        <h2>{about.title}</h2>
        <Intro page={about} />
        {rows(about,'mission')[0] && <p className="quote">{rows(about,'mission')[0].values.name}</p>}
        <More href="/about">了解办学理念</More>
      </div>
    </section>}
    {programs && <section className="curriculum">
      <div className="wrap">
        <div className="intro-row"><h2>{programs.title}</h2><More href="/programs">查看课程介绍</More></div>
        <Intro page={programs} />
        {!!courses.length && <div className="domains">
          {courses.map((v,i) => <a href={'/programs#domain-' + i} key={i}>
            <Material name={v.values.name}/><b>{v.values.name}</b>
            <span>{v.values.example || v.values.text}</span></a>)}
        </div>}
        {!!rows(programs, 'class').length && <div className="classes">
          {rows(programs,'class').map((c,i) => <a key={i} href={'/programs#class-' + i}>
            <strong>{c.values.name}</strong>{c.values.age && <span>{c.values.age}</span>}<span aria-hidden="true">→</span></a>)}
        </div>}
      </div>
    </section>}
    {day && <section className="day-teaser wrap">
      <div><h2>{day.title}</h2><Intro page={day} /><More href="/day">作息与保育安排</More></div>
      {!!rows(day, 'time').length && <ol className="mini-time">
        {rows(day,'time').slice(0,8).map((v,i) => <li key={i}><TimeLabel text={v.values.time}/>{v.values.name}</li>)}
      </ol>}
    </section>}
    {!!others && <section className="meet"><div className="wrap" style={{gridTemplateColumns:`repeat(${others},minmax(0,1fr))`}}>
      {([['team',team],['campus',campus]] as const).map(([key, page]) => page && <div key={key}>
        <h2>{page.title}</h2>
        <Intro page={page}/>
        <More href={'/' + key}>{key === 'team' ? '认识老师' : '走进园区'}</More>
      </div>)}
    </div></section>}
  </div>;
}

export function VisitStrip({ book }: Props) {
  const visit = book.pages.visit!;
  const first = rows(visit,'contact')[0]?.values;
  return <aside className="visit-strip">
    <div className="wrap">
      <div><h2>{visit.title}</h2>
        {first?.address ? <p>{first.address}</p> : <Intro page={visit} />}
      </div>
      {first?.phone && <a href={'tel:' + first.phone.replace(/[^\d+]/g,'')}>{first.phone}</a>}
      <More href="/visit">到园与参观指引</More>
    </div>
  </aside>;
}

function GroupView({ group, items, preview }: { group: Group; items: GuideItem[]; preview?: boolean }) {
  if (!items.length) return null;
  const kind = group.kind;
  const meta = group.fields.filter(([k]) => !['name','text'].includes(k));
  const qr = kind === 'contact' || kind === 'apply';
  return <section className={'guide-group group-' + kind} id={kind}>
    <h2>{group.label}</h2>
    <div className="entries">
      {items.map((item,i) => {
        const v = item.values;
        const fields = meta.filter(([id]) => v[id] && id !== 'color' && !(kind === 'time' && id === 'time'));
        const hasPhoto = item.image !== 'none';
        return <article id={kind + '-' + i} key={i} className={'entry' + (hasPhoto ? ' has-photo' : '')}>
          {kind === 'time' && <TimeLabel text={v.time} detail/>}
          {kind === 'step' && <span className="step-count">{i+1}</span>}
          {kind === 'domain' && !hasPhoto && <Material name={v.name}/>}
          <Photo item={item} preview={preview} qr={qr}/>
          <div className="entry-copy">
            <h3>{v.name}</h3>
            {!!fields.length && <dl>{fields.map(([id,label,type]) =>
              <div key={id}><dt>{label}</dt><dd>
                {type === 'link' ? (/^https:\/\/[^\s]+$/i.test(v[id]) ?
                  <a href={v[id]} target="_blank" rel="noopener noreferrer">{label} ↗</a> : <span>请检查网址</span>) :
                  type === 'phone' ? <a href={'tel:' + v[id].replace(/[^\d+]/g,'')}>{v[id]}</a> : v[id]}
              </dd></div>)}</dl>}
            {v.text && <p>{v.text}</p>}
          </div>
        </article>;
      })}
    </div>
  </section>;
}

function Groups({ book, section, preview }: Props & { section: InfoKey }) {
  const page = book.pages[section]!;
  return <>{book.schema[section].groups.map(g =>
    <GroupView key={g.kind} group={g} items={rows(page,g.kind)} preview={preview} />)}</>;
}

function DemoNote() {
  return <p className="example-note">演示资料 · 图文用于展示页面效果，具体安排以园方正式通知为准。</p>;
}

export function AdmissionGroups({ book, preview }: Props) {
  const page = book.pages.admissions;
  if (!page?.guide?.items.length) return null;
  return <div className="guide-detail">{page.guide.demo && <DemoNote />}
    <Groups book={book} preview={preview} section="admissions"/>
  </div>;
}

export function Chapter({ book, section, preview }: Props & { section: InfoKey }) {
  const page = book.pages[section]!;
  const groups = book.schema[section].groups.filter(g => rows(page,g.kind).length);
  const teaching = section === 'day' ? book.teaching ?? [] : [];
  return <div className="guide-detail">
    <header className="chapter-title">
      <h1>{page.title}</h1>
      {page.guide?.demo && <DemoNote />}
      {page.paragraphs.map((p,i) => <p key={i}>{p}</p>)}
      {page.updated && <time dateTime={page.updated}>更新于 {new Date(page.updated).toLocaleDateString('zh-CN', {dateStyle:'long', timeZone:'Asia/Shanghai'})}</time>}
    </header>
    {(groups.length > 1 || teaching.length > 0) && <nav className="contents" aria-label="本页目录">
      {groups.map(g => <a href={'#' + g.kind} key={g.kind}>{g.label}</a>)}
      {!!teaching.length && <a href="#teaching">教学过程展示</a>}
    </nav>}
    <Groups book={book} section={section} preview={preview} />
    {!!teaching.length && <section className="guide-group" id="teaching">
      <h2>教学过程展示</h2>
      <div className="entries">{teaching.map((item,i) => <article className="entry" key={i}>
        <div className="entry-copy"><h3>{item.title}</h3>
          <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{item.text}</p>
        </div>
      </article>)}</div>
    </section>}
  </div>;
}
