import { cache } from 'react';
import type { Home, GuideBook } from '../../shared/site';

export const getGuide = cache(async (): Promise<GuideBook | null> => {
  try {
    const url = new URL('/api/guide', process.env.INTERNAL_API_URL || 'http://backend:3000');
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const data: GuideBook = await response.json();
    return data.pages && data.schema ? data : null;
  } catch { return null; }
});

export const getHome = cache(async (): Promise<Home | null> => {
  try {
    const url = new URL('/api/home', process.env.INTERNAL_API_URL || 'http://backend:3000');
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const data: Home = await response.json();
    return data.name && Array.isArray(data.questions) ? data : null;
  } catch { return null; }
});

export function fallbackName() {
  return process.env.SITE_NAME?.trim() || '示范幼儿园';
}
