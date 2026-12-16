import { createHmac, timingSafeEqual } from 'node:crypto';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';

function matches(header: string | undefined, token: string | undefined) {
  if (!token) return false;
  const expected = Buffer.from('Bearer ' + token);
  const value = Buffer.from(header ?? '');
  return value.length === expected.length && timingSafeEqual(value, expected);
}

// Personal operator credentials and the old, read-only dashboard token never share scopes.
export function identity(header?: string, operatorOnly = false) {
  const seen = new Set<string>();
  const keys = new Set([process.env.GEO_TOKEN]);
  let owner: string | undefined;
  for (const item of (process.env.GEO_USERS || '').split(',').filter(Boolean)) {
    const match = /^([\w-]+\/[\w-]+):([a-f0-9]{64})$/.exec(item);
    if (!match || seen.has(match[1]!) || keys.has(match[2]!)) {
      throw new ServiceUnavailableException('工作区配置不正确');
    }
    seen.add(match[1]!);
    keys.add(match[2]!);
    if (matches(header, match[2])) owner = match[1];
  }
  if (owner) return owner;
  if (!operatorOnly) {
    if (!header && process.env.SEED_DEMO === 'true') return 'demo';
    if (matches(header, process.env.GEO_TOKEN)) return 'legacy';
  }
  throw new UnauthorizedException('请提供个人工作区令牌');
}

export function workspace(owner: string) {
  const secret = process.env.GEO_WORKSPACE_SECRET;
  if (!secret || !/^[0-9a-f]{64}$/.test(secret) || !owner.includes('/')) {
    throw new ServiceUnavailableException('工作区未配置');
  }
  return createHmac('sha256', secret).update('geo-workspace/v1/' + owner).digest('hex');
}

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
