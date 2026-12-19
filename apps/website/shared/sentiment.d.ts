import type { InsightPlatform, Mood } from './insights.js';

export type SentimentReport = {
  total: number;
  mentions: number;
  counts: Record<Mood, number>;
  trend: { day: string; total: number; positive: number; negative: number }[];
  words: Record<'positive' | 'negative', { word: string; count: number }[]>;
  excerpts: { mood: Mood; day: string; platform: InsightPlatform; text: string }[];
  evidence: Record<Mood, string[]>;
};
