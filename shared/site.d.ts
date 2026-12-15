// 三个应用只导入类型。线上文本和图片由 API 按白名单返回。
export interface Home {
  name: string;
  description: string;
  badge: string;
  navHome: string;
  navAdmissions: string;
  navQuestions: string;
  logo: string;
  hero: string;
  heroAlt: string;
  position: 'top' | 'center' | 'bottom';
  headline: string;
  accent: string;
  action: string;
  target: '/admissions' | '/#questions';
  readMore: string;
  questions: { question: string; answer: string }[];
  faqFirst: boolean;
  footer: string;
}

export interface Admissions {
  title: string;
  paragraphs: string[];
}

export interface Asset {
  id: string;
  title: string;
  usable: boolean;
  validUntil: string | null;
  withdrawnAt: string | null;
}

export interface SiteDocument<T> {
  version: number;
  live: number | null;
  value: T;
  history: {
    version: number;
    createdAt: string;
    publishedAt: string | null;
    author: string;
    value: T;
  }[];
}

export interface Workspace {
  editor: string;
  username: string;
  canManageAccounts: boolean;
  temporaryUntil: string | null;
  home: SiteDocument<Home>;
  admissions: SiteDocument<Admissions>;
  images: Asset[];
}

export interface Account {
  username: string;
  state: 'active' | 'pending' | 'disabled' | 'expired';
}

export interface SitePreview {
  home: Home;
  admissions: Admissions | null;
  publishedAt: string | null;
  section: 'home' | 'admissions';
}
