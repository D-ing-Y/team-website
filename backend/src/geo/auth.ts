import { BadRequestException, type CanActivate, type ExecutionContext, ServiceUnavailableException } from '@nestjs/common';
import type { IncomingHttpHeaders } from 'node:http';

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// The site, never the client, supplies the customer boundary. Personal owners used a slash.
export function customerOwner() {
  const id = process.env.GEO_CUSTOMER_ID;
  if (!id || !/^[A-Za-z0-9_-]{1,96}$/.test(id)) throw new ServiceUnavailableException('缺少客户配置');
  return 'customer:' + id;
}

// Temporary local development boundary until the workbench provides authenticated sessions.
// The gateway itself must remain bound to loopback. Never infer access from forwarded headers.
export function localAccess(method: string, headers: IncomingHttpHeaders) {
  if (process.env.GEO_LOCAL_ACCESS !== 'true') return false;
  const port = process.env.WEB_PORT || '8080';
  const suffix = port === '80' ? '' : ':' + port;
  const { host, origin } = headers;
  if (host !== '127.0.0.1' + suffix && host !== 'localhost' + suffix) return false;
  const site = headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  if (origin !== undefined && origin !== 'http://' + host) return false;
  if (method === 'GET' || method === 'HEAD') return true;
  return origin !== undefined && /^application\/json(?:\s*;|$)/i.test(headers['content-type'] ?? '');
}

export class GeoLocalGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    http.getResponse().setHeader('Cache-Control', 'no-store');
    const req = http.getRequest();
    if (!localAccess(req.method, req.headers)) return false;
    if (['owner', 'customerId', 'customer_id'].some(key => key in req.query)) {
      throw new BadRequestException('不支持指定客户');
    }
    return true;
  }
}
