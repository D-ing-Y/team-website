import { createHash } from 'node:crypto';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { platforms, type Platform } from './metrics.js';

// Only explicit refusals or a DNS/connect failure can put a POST back in
// the queue. Timeouts, resets, 5xx and lost receipts remain query-only.
export class NotAccepted extends Error {}
export class ExpiredRun extends Error {}

export class GeoService {
  readonly instance: string;
  private readonly origin: string;
  private recent?: { expires: number; platforms: {platform: Platform; available: boolean}[] };
  constructor(address: string, private readonly key?: string) {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) throw new Error('请检查检测服务地址');
    if (!key || key.length < 32) throw new Error('请检查检测服务凭据');
    this.origin = url.origin;
    this.instance = createHash('sha256').update(this.origin).digest('hex');
  }

  // Caller-supplied credentials, browser headers, URLs and redirects are never forwarded.
  async request(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown) {
    const response = await fetch(this.origin + '/v2/' + path, {
      headers: {
        Authorization: 'Bearer ' + this.key, 'Content-Type': 'application/json',
        'X-Expected-Customer-Id': process.env.GEO_CUSTOMER_ID!,
      },
      method, redirect: 'error', signal: AbortSignal.timeout(path.startsWith('runs/') ? 12000 : 65000),
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch((error: unknown) => {
      const cause = error instanceof Error ? error.cause as NodeJS.ErrnoException | undefined : undefined;
      if (cause && ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']
          .includes(cause.code ?? '')) throw new NotAccepted();
      throw error;
    });
    if ([401, 403, 409].includes(response.status)) throw new NotAccepted();
    if (response.status === 400) throw new BadRequestException('请核对输入内容');
    if (response.status === 410 && path.startsWith('runs/')) throw new ExpiredRun();
    if (response.status !== (path === 'runs' ? 202 : 200)) throw new ServiceUnavailableException();
    return await response.json() as Record<string, unknown>;
  }

  async availability({ allowCached = true } = {}) {
    try {
      const list = (await this.request('platforms')).platforms;
      if (!Array.isArray(list)) throw new ServiceUnavailableException();
      const values = platforms.map(platform => ({
        platform, available: list.find(item => item?.platform === platform)?.available === true,
      }));
      this.recent = { expires: Date.now() + 600_000, platforms: values };
      return { platforms: values };
    } catch {
      // Never extend the cache on failure or mark an unconfigured platform available.
      if (allowCached && this.recent && Date.now() < this.recent.expires) return { platforms: this.recent.platforms };
      return { platforms: platforms.map(platform => ({ platform, available: false })) };
    }
  }
}
