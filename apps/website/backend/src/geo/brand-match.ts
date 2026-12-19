import { brandKey, type BrandProfile } from './metrics.js';

// Compile once per report or batch. Treat every name literally, including punctuation.
// Longer matches consume nested names first, so a short alias cannot steal a competitor's mention.
export function brandMatcher(profiles: BrandProfile[], normalize = brandKey) {
  const labels = new Map<string, string>();
  for (const { name, aliases } of profiles) {
    for (const text of [name, ...aliases]) {
      const key = normalize(text);
      if (key) labels.set(key, name);
    }
  }
  const patterns = [...labels.keys()].sort((a, b) => b.length - a.length)
    .map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(patterns.join('|') || '(?!)', 'gu');
  return (normalized: string) => Array.from(normalized.matchAll(pattern),
    hit => ({ brand: labels.get(hit[0])!, label: hit[0], index: hit.index }));
}

export type BrandMatcher = ReturnType<typeof brandMatcher>;
