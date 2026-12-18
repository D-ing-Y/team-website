import {
  createCipheriv, createDecipheriv, createSecretKey, hkdfSync, randomBytes, randomUUID,
  type KeyObject,
} from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { OfficialPlatform } from '../../../packages/contracts/types.js';

export const credentialSchema = z.strictObject({
  key: z.string().regex(/^[\x21-\x7e]{1,4096}$/),
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/),
}).refine(({ key, model }) => key !== model);
export type Credential = z.infer<typeof credentialSchema>;

export function defaultModel(platform: OfficialPlatform): string {
  return { deepseek: 'deepseek-flash' }[platform];
}

function filename(profile: string, platform: OfficialPlatform): string {
  if (typeof profile !== 'string' || !/^[a-f0-9]{64}$/.test(profile) || platform !== 'deepseek') {
    throw new Error('invalid_vault_slot');
  }
  return `${profile}.${platform}.enc`;
}

// v1 file layout: version byte | 12-byte nonce | 16-byte GCM tag | ciphertext.
// The authenticated filename prevents moving credentials across users or providers.
const version = 1;
const aad = (name: string) => Buffer.from(`geo-qa/vault/v${version}/${name}`);

export class Vault {
  readonly #key: KeyObject;

  constructor(private readonly dir: string, secret: string) {
    if (!dir || !secret?.trim()) throw new Error('invalid_vault_config');
    // The server supplies a high-entropy secret, never a user password.
    const derived = Buffer.from(hkdfSync('sha256', secret, '', 'geo-qa/vault/v1', 32));
    this.#key = createSecretKey(derived);
    derived.fill(0);
  }

  async set(profile: string, platform: OfficialPlatform, credential: Credential | null): Promise<void> {
    const name = filename(profile, platform);
    const path = join(this.dir, name);
    if (credential === null) {
      await unlink(path).catch(error => {
        if (error.code !== 'ENOENT') throw new Error('vault_write_failed');
      });
      return;
    }
    const parsed = credentialSchema.safeParse(credential);
    if (!parsed.success) throw new Error('invalid_credential');
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, nonce);
    cipher.setAAD(aad(name));
    const data = Buffer.concat([cipher.update(JSON.stringify(parsed.data), 'utf8'), cipher.final()]);
    const sealed = Buffer.concat([Buffer.from([version]), nonce, cipher.getAuthTag(), data]);
    const temp = join(this.dir, `.${randomUUID()}.tmp`);
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await writeFile(temp, sealed, { mode: 0o600, flag: 'wx' });
      await rename(temp, path);
    } catch {
      await unlink(temp).catch(() => {});
      throw new Error('vault_write_failed');
    }
  }

  async get(profile: string, platform: OfficialPlatform): Promise<Credential | null> {
    const name = filename(profile, platform);
    const sealed = await readFile(join(this.dir, name)).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw new Error('vault_read_failed');
    });
    if (!sealed) return null;
    try {
      if (sealed.length <= 29 || sealed[0] !== version) throw new Error();
      const decipher = createDecipheriv('aes-256-gcm', this.#key, sealed.subarray(1, 13));
      decipher.setAAD(aad(name));
      decipher.setAuthTag(sealed.subarray(13, 29));
      const data = Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]);
      return credentialSchema.parse(JSON.parse(data.toString('utf8')));
    } catch {
      // Never expose raw JSON, validation messages, paths or OpenSSL errors.
      throw new Error('vault_read_failed');
    }
  }

  async summary(profile: string) {
    const credential = await this.get(profile, 'deepseek');
    return { deepseek: { configured: !!credential, model: credential?.model ?? defaultModel('deepseek') } };
  }
}
