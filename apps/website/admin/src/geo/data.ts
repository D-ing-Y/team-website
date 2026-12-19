import { useEffect, useState } from 'react';

export const labels = {
  deepseek: 'DeepSeek', doubao: '豆包', qwen: '千问', yuanbao: '腾讯元宝', kimi: 'Kimi', wenxin: '百度文心',
};
export type Platform = keyof typeof labels;
export type Metrics = {
  total: number; mentions: number; rate: number;
  recommended: number; first: number; top3: number; top5: number;
};
export type Overview = {
  brand: string; sourceCount: number; start: string; end: string; questions: number;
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
export function useGeo<T>(url: string, attempt = 0) {
  const [result, set] = useState<Result<T>>();
  useEffect(() => {
    const controller = new AbortController();
    set(undefined);
    async function load() {
      try {
        const data = await call<T>(url, 'GET', undefined, controller.signal);
        if (!controller.signal.aborted) set({ data });
      } catch (e) {
        if (!controller.signal.aborted) set({ error: e instanceof RequestError ? e.status : 0 });
      }
    }
    void load();
    return () => controller.abort();
  }, [url, attempt]);
  return result;
}

const colors = ['#3464ff', '#f087ad', '#9170ee', '#12ae95', '#ed992f'];
export const color = (i: number) => colors[i] ?? ('hsl(' + i * 137 % 360 + ' 60% 45%)');
export const pct = (n: number) => n.toFixed(1) + '%';

export type Link = { title: string; site: string; url: string };
export type Run = {
  id: string; status: 'running' | 'completed' | 'ended';
  createdAt: string; questions: string[]; platforms: Platform[];
  finished: number; total: number;
};
export type Detail = Run & {
  results: {
    question_index: number; platform: Platform; answer: string;
    answer_status: 'completed' | 'empty';
    search_status: 'verified' | 'unverified';
    sources: Link[]; citations: Link[];
  }[];
};

export type Settings = { questions: string[]; platforms: Platform[]; version: number; updatedAt: string | null };
export type Availability = { platforms: { platform: Platform; available: boolean }[] };

export class RequestError extends Error {
  constructor(readonly status: number) { super('请求失败'); }
}

export async function call<T>(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', data?: unknown, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(path === 'platforms' || method === 'POST' ? 75000 : 12000);
  const res = await fetch('/api/geo/' + path, {
    method, cache: 'no-store', mode: 'same-origin', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json', 'X-Site-Editor': '1' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (path !== 'session' && (res.status === 401 || res.status === 403)) {
    window.dispatchEvent(new CustomEvent('geo-session-ended', { detail: res.status }));
  }
  if (!res.ok) throw new RequestError(res.status);
  return res.json();
}

export const platforms = Object.keys(labels) as Platform[];
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
export const formattedTime = (value: string) => time.format(new Date(value));
