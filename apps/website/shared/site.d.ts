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
  guide?: { visible: boolean; demo: boolean; items: GuideItem[] };
}

export type InfoKey = 'about' | 'programs' | 'team' | 'campus' | 'day' | 'visit' | 'admissions';
export type PageKey = 'home' | InfoKey;
export type StoryCategory = 'review' | 'notice' | 'insight';
export type StoryPhoto = { id: string; after: number; caption: string; alt: string };
export interface Story {
  category: StoryCategory;
  title: string;
  summary: string;
  body: string;
  photos: StoryPhoto[];
}
export interface WritingInput {
  topic: string;
  audioEvidence?: string;
  audioReviewed?: boolean;
  plan?: string;
  record?: string;
  notes?: string;
  images?: string[];
  allowImages?: boolean;
}
export interface WritingDraft extends Story {
  titles: string[];
  facts: string[];
  questions: string[];
  tags: string[];
  checks: string[];
}
export interface StoryRecord {
  id: string;
  version: number;
  live: number | null;
  updated: string;
  value: Story;
}
export type WriterDesk = { ready: boolean; images: Asset[]; articles: StoryRecord[]; more: boolean };
export type PublicStory = Story & { id: string; published: string };
export type StoryFeed = { articles: PublicStory[]; more: boolean };
export interface GuideItem {
  kind: string;
  values: Record<string, string>;
  image: string;
  alt: string;
}
export type GuideField = [string, string, ('text' | 'area' | 'link' | 'phone' | 'color')?];
export type Group = { kind: string; label: string; fields: GuideField[]; photo?: string; limit?: number };
export type GuideSchema = Record<InfoKey, { name: string; groups: Group[] }>;
export type GuideBook = {
  teaching?: {title:string; text:string}[];
  schema: GuideSchema;
  pages: Partial<Record<InfoKey, Admissions & { updated: string | null }>>;
};

export interface Asset {
  id: string;
  title: string;
  usable: boolean;
  validUntil: string | null;
  withdrawnAt: string | null;
}

export interface SiteDocument<T> {
  unavailable?: string;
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

export interface Workspace extends Record<InfoKey, SiteDocument<Admissions>> {
  schema: GuideSchema;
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
  section: PageKey;
  book: GuideBook;
}
