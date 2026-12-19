import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Pool } from 'pg';
import { brandKey, brands } from './metrics.js';

type BrandSettings = { version: number; competitors: string[] };

export function brandSettings(raw: unknown): BrandSettings {
  const { version, competitors } = (raw ?? {}) as Record<string, unknown>;
  if (!raw || Object.keys(raw).length !== 2 || !Number.isInteger(version) ||
      typeof version !== 'number' || version < 0 || version >= 2147483647 ||
      !Array.isArray(competitors) || competitors.length > 10) {
    throw new BadRequestException('请提供名单版本及最多 10 个监控品牌');
  }
  const seen = new Set([brandKey(brands([])[0]!)]);
  return { version, competitors: competitors.map(name => {
    if (typeof name !== 'string' || name.trim().length > 100 ||
        /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}|]/u.test(name.normalize('NFKC'))) {
      throw new BadRequestException('请填写不超过 100 字的单行品牌名');
    }
    const key = brandKey(name);
    if (!/[\p{L}\p{N}]/u.test(key) || seen.has(key)) {
      throw new BadRequestException('品牌名不能为空、重复或与本园相同');
    }
    seen.add(key);
    return name.trim();
  }) };
}

export async function loadBrands(db: Pool, owner: string) {
  const { rows } = await db.query<BrandSettings>(
    'SELECT competitors, version FROM geo.brand_settings WHERE owner=$1', [owner]);
  return { names: brands(rows[0]?.competitors), version: rows[0]?.version ?? 0 };
}

export async function saveBrands(db: Pool, owner: string, raw: unknown) {
  const { competitors, version } = brandSettings(raw);
  const result = version === 0
    ? await db.query<BrandSettings>(`INSERT INTO geo.brand_settings (owner, competitors)
        VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING competitors, version`, [owner, competitors])
    : await db.query<BrandSettings>(`UPDATE geo.brand_settings SET competitors=$2, version=version+1, updated_at=now()
        WHERE owner=$1 AND version=$3 RETURNING competitors, version`, [owner, competitors, version]);
  if (!result.rowCount) throw new ConflictException('品牌名单已更新，请重新读取');
  return result.rows[0]!;
}
