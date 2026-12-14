// Release notes (P9-13, 14 §10 "What's new"): one Markdown file per language in
// `content/whats-new`, a `## x.y.z {#vx-y-z}` section per release, newest first. Pure code
// shared by the server loader and the tests.
import { type Block, plainText } from '../help/markdown';

export interface ReleaseNotes {
  version: string;
  /** Anchor of the section (`v1-0-0`). */
  id: string;
  /** The section's text without its heading. */
  blocks: Block[];
}

export interface WhatsNew {
  title: string;
  /** Text before the first release. */
  intro: Block[];
  releases: ReleaseNotes[];
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

/** -1, 0 or 1, comparing `x.y.z` numerically (1.10.0 is after 1.9.0). */
export function compareVersions(a: string, b: string): number {
  const pa = VERSION.exec(a)?.slice(1).map(Number) ?? [0, 0, 0];
  const pb = VERSION.exec(b)?.slice(1).map(Number) ?? [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Splits the parsed file into its releases; a `##` heading that is not a version is text. */
export function splitReleases(blocks: readonly Block[]): WhatsNew {
  let title = '';
  const intro: Block[] = [];
  const releases: ReleaseNotes[] = [];
  for (const b of blocks) {
    if (b.kind === 'heading' && b.level === 1 && !title) {
      title = plainText(b.children);
      continue;
    }
    const version = b.kind === 'heading' && b.level === 2 ? plainText(b.children).trim() : '';
    if (b.kind === 'heading' && VERSION.test(version)) {
      releases.push({ version, id: b.id ?? `v${version.replaceAll('.', '-')}`, blocks: [] });
      continue;
    }
    (releases.at(-1)?.blocks ?? intro).push(b);
  }
  return { title, intro, releases };
}

/**
 * Whether this device should show the release's notes now: only when it has seen an older
 * release here. A device that never saw one (a new user, a new browser) just remembers the
 * current release — notes about changes they never lived through would only be noise.
 */
export function shouldShow(seen: string | null, current: string): boolean {
  return seen !== null && compareVersions(seen, current) < 0;
}
