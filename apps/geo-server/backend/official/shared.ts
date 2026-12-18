import type { Outcome } from '../../../../packages/contracts/types.js';

export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function objects(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

export function source(out: Outcome, card: JsonObject): void {
  if (typeof card.url !== 'string') return;
  const url = URL.parse(card.url);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
  if (out.sources.some(s => s.url === card.url)) return;
  const site = card.sitename || card.site_name;
  out.sources.push({
    title: typeof card.title === 'string' ? card.title : '',
    url: card.url,
    site: typeof site === 'string' && site ? site : url.hostname,
  });
}

// A request may contain multiple searches. Keep proof from any successful one.
export function search(out: Outcome, success: boolean): void {
  if (success) {
    out.search_status = 'verified';
    out.search_evidence = out.sources.length ? 'tool_result' : 'search_completed';
  } else if (out.search_status !== 'verified') {
    out.search_status = 'failed';
  }
}
