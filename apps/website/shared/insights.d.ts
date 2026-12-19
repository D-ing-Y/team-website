export type InsightPlatform = 'deepseek' | 'doubao' | 'qwen' | 'yuanbao' | 'kimi' | 'wenxin';
export type Mood = 'positive' | 'neutral' | 'negative' | 'unknown';
export type InsightLink = { url: string; title: string; site: string };

// Internal input to the reports. Full answers are requested separately by id.
export type InsightSample = {
  id: string;
  day: string;
  platform: InsightPlatform;
  questionId: string;
  question: string;
  answer: string;
  mentioned: boolean;
  sentiment: Mood;
  citations: InsightLink[];
  sources: InsightLink[];
};

export type SentimentSample = Omit<InsightSample, 'citations' | 'sources'>;
