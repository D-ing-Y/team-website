import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Pool } from 'pg';
import { brandKey, brands, type BrandProfile } from './metrics.js';

type BrandSettings = { version: number; competitors: string[]; profiles: BrandProfile[] };

export function brandSettings(raw: unknown): BrandSettings {
  const { version, competitors, profiles } = (raw ?? {}) as Record<string, unknown>;
  if (!raw || Object.keys(raw).length !== 2 ||
      typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version >= 2147483647 ||
      !(Array.isArray(profiles) && profiles.length >= 1 && profiles.length <= 11 ||
        Array.isArray(competitors) && competitors.length <= 10)) {
    throw new BadRequestException('请提供名单版本、本园及最多 10 个监控品牌');
  }
  const seen = new Set<string>();
  function validate(name: unknown) {
    if (typeof name !== 'string' || name.trim().length > 100 ||
        /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}|]/u.test(name.normalize('NFKC'))) {
      throw new BadRequestException('请填写不超过 100 字的单行品牌名或别名');
    }
    const key = brandKey(name);
    if (!/[\p{L}\p{N}]/u.test(key) || seen.has(key)) {
      throw new BadRequestException('品牌名或别名不能为空或重复');
    }
    seen.add(key);
    return name.trim();
  }
  const list = Array.isArray(competitors)
    ? [brands([])[0], ...competitors].map(name => ({ name, aliases: [] })) : profiles as unknown[];
  const validated = list.map(profile => {
    const { name, aliases } = (profile ?? {}) as Record<string, unknown>;
    if (!profile || Object.keys(profile).length !== 2 || !Array.isArray(aliases) || aliases.length > 10) {
      throw new BadRequestException('每个品牌最多设置 10 个别名');
    }
    return { name: validate(name), aliases: aliases.map(validate) };
  });
  return { version, profiles: validated, competitors: validated.slice(1).map(profile => profile.name) };
}

export async function loadBrands(db: Pool, owner: string) {
  const { rows } = await db.query<Omit<BrandSettings, 'profiles'> & { profiles: BrandProfile[] | null }>(
    'SELECT competitors, profiles, version FROM geo.brand_settings WHERE owner=$1', [owner]);
  const profiles = rows[0]?.profiles ?? brands(rows[0]?.competitors).map(name => ({ name, aliases: [] }));
  return { profiles, names: profiles.map(profile => profile.name), version: rows[0]?.version ?? 0 };
}

export async function saveBrands(db: Pool, owner: string, raw: unknown) {
  const { competitors, profiles, version } = brandSettings(raw);
  // A pre-upgrade editor cannot see aliases or changes to the primary name.
  // The version predicate below also guards changes between this read and update.
  if (version && !Object.hasOwn(raw as object, 'profiles')) {
    const current = await loadBrands(db, owner);
    if (current.names[0] !== profiles[0]!.name || current.profiles.some(p => p.aliases.length)) {
      throw new ConflictException('请使用新版工作台编辑名称和别名');
    }
  }
  const values = [owner, competitors, JSON.stringify(profiles)];
  const result = version === 0
    ? await db.query<BrandSettings>(`INSERT INTO geo.brand_settings (owner, competitors, profiles)
        VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING competitors, profiles, version`, values)
    : await db.query<BrandSettings>(`UPDATE geo.brand_settings
        SET competitors=$2, profiles=$3, version=version+1, updated_at=now()
        WHERE owner=$1 AND version=$4 RETURNING competitors, profiles, version`, [...values, version]);
  if (!result.rowCount) throw new ConflictException('品牌名单已更新，请重新读取');
  return result.rows[0]!;
}
