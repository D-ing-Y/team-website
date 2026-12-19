import type { InsightPlatform } from './insights.js';

export type FactClaim = {
  id: string;
  day: string;
  platform: InsightPlatform;
  question: string;
  excerpt: string;
  status: 'matched' | 'review' | 'missing';
};
export type FactItem = { label: string; official: string[]; claims: FactClaim[] };
export type FactReport = {
  matched: number;
  comparable: number;
  score: number | null;
  items: FactItem[];
};
