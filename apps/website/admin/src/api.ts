import { useEffect, useEffectEvent } from 'react';
import type { Asset } from '../../shared/site';

export class RequestError extends Error {
  constructor(public status: number, message = '请求失败') { super(message); }
}

// Use the same origin policy for both workbenches, including JSON PUTs and image uploads.
export function workbenchFetch(path: string, options: RequestInit) {
  return fetch(path, { ...options, mode: 'same-origin', referrerPolicy: 'same-origin',
    cache: 'no-store', redirect: 'error' });
}

export async function failure(response: Response) {
  const error = await response.json().catch(() => ({}));
  const text = response.status === 429 ? '登录次数过多，请稍后再试。' :
    response.status === 413 ? '图片超过 5 MB，请缩小后再上传。' :
    typeof error?.message === 'string' && /[\u4e00-\u9fff]/.test(error.message) ?
      error.message : '操作未完成，请检查服务后重试。';
  return new RequestError(response.status, text);
}

// Recheck when returning from another tab or from the browser's back/forward cache.
export function useWorkspaceSession(active: boolean, onEnd: (status: number, message: string) => void) {
  const end = useEffectEvent(onEnd);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    async function recheck() {
      if (document.hidden) return;
      try {
        const response = await workbenchFetch('/api/geo/session', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        });
        if (response.status === 401 || response.status === 403) {
          const error = await failure(response);
          if (!controller.signal.aborted) end(error.status, error.message);
        }
      } catch { /* A transient connection failure does not invalidate the session. */ }
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void recheck(); };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('pageshow', restore);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('pageshow', restore);
    };
  }, [active]);
}

export async function api<T = void>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const form = data instanceof FormData;
  const response = await workbenchFetch('/api/admin/' + path, {
    method, signal: AbortSignal.timeout(30000),
    headers: { 'X-Site-Editor': '1', ...(!form && data ? { 'content-type': 'application/json' } : {}) },
    body: form ? data : JSON.stringify(data),
  }).catch(() => { throw new RequestError(0, '连接中断，请检查网络后重新读取，核对最近一次保存结果。'); });
  if (!response.ok) throw await failure(response);
  return response.status === 204 ? undefined as T : response.json();
}

export function time(date: string) {
  return new Date(date).toLocaleString('zh-CN', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai',
  });
}

export function picture(id: string, slot: 'hero' | 'logo', images: Asset[]) {
  if (id === 'default') return slot === 'hero' ? '/garden.webp' : '/icon.svg';
  if (id === 'none' || !images.some(x => x.id === id && x.usable)) return '';
  return '/api/admin/images/' + id;
}
