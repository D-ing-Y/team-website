import {
  BadRequestException, type CanActivate, type ExecutionContext, ForbiddenException, ServiceUnavailableException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { requireAdministrator, type EditorRequest } from '../editor.js';

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// The site, never the client, supplies the customer boundary. Personal owners used a slash.
export function customerOwner() {
  const id = process.env.GEO_CUSTOMER_ID;
  if (!id || !/^[A-Za-z0-9_-]{1,96}$/.test(id)) throw new ServiceUnavailableException('缺少客户配置');
  return 'customer:' + id;
}

// Runs only after EditorGuard has checked the session, account status and write origin.
export class GeoAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<EditorRequest & { query: Record<string, unknown> }>();
    requireAdministrator(req.session?.username);
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
      throw new ForbiddenException('请从本站管理页操作。');
    }
    if (!['GET', 'HEAD'].includes(req.method ?? '') &&
        !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
      throw new BadRequestException('请使用 JSON 提交。');
    }
    if (['owner', 'customerId', 'customer_id'].some(key => key in req.query)) {
      throw new BadRequestException('不支持指定客户');
    }
    return true;
  }
}

export function relayKey() {
  const key = process.env.GEO_RELAY_KEY;
  if (!key || !/^[0-9a-f]{64}$/.test(key)) throw new ServiceUnavailableException('暂时无法连接检测服务');
  return key;
}

// The collector has no public route and accepts only calls from the site backend.
export class RelayGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const { headers } = context.switchToHttp().getRequest<IncomingMessage>();
    const auth = headers.authorization;
    return !!auth && /^Bearer [0-9a-f]{64}$/.test(auth) &&
      timingSafeEqual(Buffer.from(auth.slice(7)), Buffer.from(relayKey())) &&
      headers['x-expected-customer-id'] === process.env.GEO_CUSTOMER_ID;
  }
}
