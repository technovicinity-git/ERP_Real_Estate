// Server only: reads `content/whats-new/<locale>.md` (traced into the standalone image by
// next.config.ts). Bangla falls back to English when the file is missing.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Locale } from '@nexus/i18n';

import { parseMarkdown } from '../help/markdown';
import { splitReleases, type WhatsNew } from './notes';

export const WHATS_NEW_DIR = path.join(process.cwd(), 'content', 'whats-new');

type Loaded = WhatsNew & { locale: Locale };
/** The files ship with the image and never change while it runs: read each language once. */
const cache = new Map<Locale, Promise<Loaded>>();

export function loadWhatsNew(locale: Locale): Promise<Loaded> {
  let hit = cache.get(locale);
  if (!hit || process.env['NODE_ENV'] !== 'production') {
    hit = read(locale);
    cache.set(locale, hit);
  }
  return hit;
}

async function read(locale: Locale): Promise<Loaded> {
  for (const l of locale === 'en' ? (['en'] as const) : ([locale, 'en'] as const)) {
    try {
      const text = await readFile(path.join(WHATS_NEW_DIR, `${l}.md`), 'utf8');
      return { ...splitReleases(parseMarkdown(text)), locale: l };
    } catch {
      // try the next language
    }
  }
  return { title: '', intro: [], releases: [], locale: 'en' };
}
