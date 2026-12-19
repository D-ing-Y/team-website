import { labels, pct, type Metrics, type Platform } from './data';

export type PlatformRate = Metrics & { platform: Platform };
export type Question = { id: string; question: string };
export type Detail = Metrics & {
  id: string; platforms: PlatformRate[]; leaders: string[]; leaderCount: number;
};
export type Period = 'day' | 'week' | 'month';
export type Report = {
  brand: string; start: string; end: string; summary: Metrics; platforms: PlatformRate[];
  options: Question[]; rows: Detail[];
  trends: Record<Period, { day: string; end: string; mentions: number; total: number; rate: number | null }[]>;
};

export const types = ['常提到', '偶尔提到', '没提到'] as const;
export const frequency = ({ mentions, total }: Metrics) =>
  mentions * 2 > total ? types[0] : mentions ? types[1] : types[2];

function csvField(value: string | number) {
  const text = String(value);
  // Quoting alone does not stop spreadsheet programs interpreting a question as a formula.
  const safe = /^\s*[=+@\-＝＋＠－]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function exportQuestions(data: Report, rows: Detail[], questions: Map<string, string>) {
  const header = ['园所', '开始日期', '结束日期', '问法', '结论', '提及次数', '有效回答', '提及率', '首推', '前三', '前五',
    ...data.platforms.flatMap(({ platform }) => ['提及次数', '有效回答', '提及率'].map(name => labels[platform] + name)),
    'AI 更常推荐', '每个领先品牌推荐次数'];
  const values = rows.map(row => [
    data.brand, data.start, data.end, questions.get(row.id)!, frequency(row), row.mentions, row.total,
    pct(row.rate), pct(row.first), pct(row.top3), pct(row.top5),
    ...row.platforms.flatMap(p => [p.mentions, p.total, p.total ? pct(p.rate) : '']),
    row.leaders.join('、'), row.leaderCount,
  ]);
  const csv = [header, ...values].map(row => row.map(csvField).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  link.download = '提及率_' + data.start + '_' + data.end + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
