export type CitationQuestion = {
  id: string;
  question: string;
  intent: string;
  ids: string[];
};

export type CitationArticle = {
  url: string;
  title: string;
  domain: string;
  site: string;
  ids: string[];
};

export type CitationSet = {
  total: number;
  articles: CitationArticle[];
};

export type CitationReport = {
  total: number;
  questions: CitationQuestion[];
  citations: CitationSet;
  sources: CitationSet;
};
