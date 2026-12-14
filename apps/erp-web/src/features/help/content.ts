// Server only: reads a guide from `content/help/<locale>/<slug>.md` (next to the app, so
// `next start` and the standalone image find it — next.config.ts traces the folder into the
// image). The slug must be a known guide (no path from the URL reaches the file system); a
// guide missing in Bangla falls back to English.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Locale } from '@nexus/i18n';

import { HELP_GUIDES, type HelpPart, isGuideSlug } from './guides';
import { type Block, type GuideOutline, outline, parseMarkdown } from './markdown';

export const HELP_DIR = path.join(process.cwd(), 'content', 'help');

export interface LoadedGuide extends GuideOutline {
  slug: string;
  part: HelpPart;
  blocks: Block[];
  /** The language the text is in (en when the Bangla text is missing). */
  locale: Locale;
}

async function read(locale: Locale, slug: string): Promise<string | null> {
  try {
    return await readFile(path.join(HELP_DIR, locale, `${slug}.md`), 'utf8');
  } catch {
    return null;
  }
}

export async function loadGuide(locale: Locale, slug: string): Promise<LoadedGuide | null> {
  const guide = HELP_GUIDES.find((g) => g.slug === slug);
  if (!guide || !isGuideSlug(slug)) return null;
  let text = await read(locale, slug);
  let used = locale;
  if (text === null && locale !== 'en') {
    text = await read('en', slug);
    used = 'en';
  }
  if (text === null) return null;
  const blocks = parseMarkdown(text);
  return { slug, part: guide.part, blocks, locale: used, ...outline(blocks) };
}

export async function loadAllGuides(locale: Locale): Promise<LoadedGuide[]> {
  const all = await Promise.all(HELP_GUIDES.map((g) => loadGuide(locale, g.slug)));
  return all.filter((g): g is LoadedGuide => g !== null);
}
