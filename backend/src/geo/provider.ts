import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { workspace } from './auth.js';

export class MissingRun extends Error {}
export type Method = 'GET' | 'PUT' | 'POST' | 'DELETE';

export class Lianwen {
  readonly instance: string;
  private readonly origin: string;
  constructor(address: string, private readonly key?: string) {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) throw new Error('请检查联问地址');
    this.origin = url.origin;
    this.instance = createHash('sha256').update(this.origin).digest('hex');
  }

  async request(owner: string, path: string, method: Method = 'GET', body?: unknown) {
    // No caller-supplied headers, workspace, redirects or upstream addresses.
    const headers: Record<string, string> = {
      Origin: this.origin, 'Content-Type': 'application/json', 'X-Workspace': workspace(owner),
    };
    if (this.key) headers.Authorization = 'Bearer ' + this.key;
    try {
      const response = await fetch(this.origin + '/site/' + path, {
        method, headers, redirect: 'error', signal: AbortSignal.timeout(path.startsWith('runs/') ? 12000 : 65000),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.status === 400) throw new BadRequestException('请核对输入内容');
      if (response.status === 409) throw new ConflictException('账号未就绪或已有任务运行，请刷新连接');
      if (response.status === 404 && path.startsWith('runs/')) throw new MissingRun();
      if (response.status !== (path === 'runs' ? 202 : 200)) throw new Error();
      return await response.json() as Record<string, unknown>;
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof ConflictException || error instanceof MissingRun) throw error;
      throw new ServiceUnavailableException('联问暂时不可用，请检查连接与服务配置');
    }
  }
}
