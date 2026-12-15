import type { Asset } from '../../shared/site';

export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = void>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const form = data instanceof FormData;
  const response = await fetch('/api/admin/' + path, {
    method, cache: 'no-store', signal: AbortSignal.timeout(30000),
    headers: { 'X-Site-Editor': '1', ...(!form && data ? { 'content-type': 'application/json' } : {}) },
    body: form ? data : JSON.stringify(data),
  }).catch(() => { throw new RequestError(0, '连接中断，请检查网络后重新读取，核对最近一次保存结果。'); });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const text = response.status === 429 ? '登录次数过多，请稍后再试。' :
      response.status === 413 ? '图片超过 5 MB，请缩小后再上传。' :
      typeof error.message === 'string' && /[\u4e00-\u9fff]/.test(error.message) ?
        error.message : '操作未完成，请检查服务后重试。';
    throw new RequestError(response.status, text);
  }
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
