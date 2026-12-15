import { timingSafeEqual } from 'node:crypto';

export function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error('Missing ' + name);
  return value;
}

export function timeoutMs() {
  const timeout = Number(process.env.QUESTION_TIMEOUT_MS || 180_000);
  if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 2_147_480_000) {
    throw new Error('Invalid QUESTION_TIMEOUT_MS');
  }
  return timeout;
}

export function authorized(header: string | undefined, token: string) {
  const expected = Buffer.from('Bearer ' + token);
  const given = Buffer.from(header ?? '');
  return !!token && given.length === expected.length && timingSafeEqual(given, expected);
}
