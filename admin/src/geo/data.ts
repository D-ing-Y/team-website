import { useEffect, useState } from 'react';

export const labels = { deepseek: 'DeepSeek', doubao: '豆包', qwen: '千问', yuanbao: '腾讯元宝' };
export type Platform = keyof typeof labels;
export type Metrics = {
  total: number; mentions: number; rate: number;
  recommended: number; first: number; top3: number; top5: number;
};
export type Overview = {
  brand: string; demo: boolean; operator: boolean; connected: boolean; sourceCount: number; start: string; end: string; questions: number;
  ranking: (Metrics & { brand: string; rank: number | null })[];
  platforms: (Metrics & { platform: Platform })[];
  trend: { day: string; rates: (number | null)[] }[];
  citations: { domain: string; count: number }[];
  sentiment: { positive: number; neutral: number; negative: number; unknown: number };
};
export type Answer = {
  mentioned: boolean; position: number | null; sentiment: string | null;
  day: string; platform: Platform; question: string; answer: string; citations: string[]; sources: Link[];
};

type Result<T> = { data: T } | { error: number };
export function useGeo<T>(url: string, token: string, attempt = 0) {
  const [result, set] = useState<Result<T>>();
  useEffect(() => {
    const controller = new AbortController();
    set(undefined);
    async function load() {
      try {
        const response = await fetch('/api/geo/' + url, {
          cache: 'no-store', headers: token ? { Authorization: 'Bearer ' + token } : {},
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        });
        const value = response.ok ? { data: await response.json() as T } : { error: response.status };
        if (!controller.signal.aborted) set(value);
      } catch {
        if (!controller.signal.aborted) set({ error: 0 });
      }
    }
    void load();
    return () => controller.abort();
  }, [url, token, attempt]);
  return result;
}

export const colors = ['#3464ff', '#f087ad', '#9170ee', '#12ae95', '#ed992f'];
export const color = (i: number) => colors[i] ?? ('hsl(' + i * 137 % 360 + ' 60% 45%)');
export const pct = (n: number) => n.toFixed(1) + '%';

export type Link = { title: string; site: string; url: string };
export type Run = {
  id: string; status: 'submitting' | 'running' | 'completed' | 'interrupted' | 'uncertain' | 'rejected';
  createdAt: string; questions: string[]; platforms: Platform[]; paused: Platform[];
  finished: number; total: number; issue: string | null;
};
export type Detail = Run & {
  results: {
    question_index: number; question: string; platform: Platform; answer: string;
    answer_status: 'completed' | 'needs_login' | 'partial' | 'failed';
    search_status: 'verified' | 'unverified' | 'failed'; error: string | null;
    sources: Link[]; citations: Link[]; search_evidence: string | null;
  }[];
};

export async function call<T>(token: string, path: string, method = 'GET', data?: unknown): Promise<T> {
  const res = await fetch('/api/geo/' + path, {
    method, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(75000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!res.ok) {
    const messages: Record<number, string> = {
      400: '请核对输入内容', 401: '请重新输入个人令牌', 404: '无法查看此批次',
      409: '账号未就绪或已有任务运行，请刷新连接并查看历史',
    };
    throw Object.assign(new Error(messages[res.status] || '联问暂时无法连接，请稍后重试'), { status: res.status });
  }
  return res.json();
}
