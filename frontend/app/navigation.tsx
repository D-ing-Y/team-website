import type { Home } from '../../shared/site';

export default function Navigation({ home, detail }: { home: Home | null; detail: boolean }) {
  return (
    <nav className="navigation" aria-label="主导航">
      <a href="/" aria-current={!detail ? 'page' : undefined}>{home?.navHome || '首页'}</a>
      <a href="/admissions" aria-current={detail ? 'page' : undefined}>{home?.navAdmissions || '招生简章'}</a>
      {!!home?.questions.length && <a href="/#questions">{home.navQuestions}</a>}
    </nav>
  );
}
