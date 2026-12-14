// What's new and feedback (P9-13): release-note parsing, when the dialog opens, the notes files
// themselves (EN and BN list the same releases; the newest is this build's runtime version),
// the dialog's once-per-device behaviour, and the screenshot size helpers.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { base64Bytes, fitWithin } from '../src/features/feedback/screenshot';
import { parseMarkdown } from '../src/features/help/markdown';
import { loadWhatsNew } from '../src/features/whats-new/content';
import { compareVersions, shouldShow, splitReleases } from '../src/features/whats-new/notes';
import { WhatsNewDialog } from '../src/features/whats-new/WhatsNewDialog';
import { makeWrapper } from './shell-support';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: ComponentProps<'a'>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

describe('release notes', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('0.9.9', '1.0.0')).toBe(-1);
  });

  it('splits a file into title, intro and releases; other ## headings stay text', () => {
    const notes = splitReleases(
      parseMarkdown(
        [
          "# What's new",
          'Intro.',
          '## 1.1.0 {#v1-1-0}',
          '- Faster',
          '## Known issues',
          'None.',
          '## 1.0.0',
          'First.',
        ].join('\n'),
      ),
    );
    expect(notes.title).toBe("What's new");
    expect(notes.intro).toHaveLength(1);
    expect(notes.releases.map((r) => [r.version, r.id, r.blocks.length])).toEqual([
      ['1.1.0', 'v1-1-0', 3],
      ['1.0.0', 'v1-0-0', 1],
    ]);
  });

  it('shows only after an upgrade on this device', () => {
    expect(shouldShow(null, '1.0.0')).toBe(false);
    expect(shouldShow('1.0.0', '1.0.0')).toBe(false);
    expect(shouldShow('1.0.0', '1.1.0')).toBe(true);
    expect(shouldShow('1.2.0', '1.1.0')).toBe(false);
  });

  it('EN and BN list the same releases, newest first, and the newest is this build', async () => {
    const [en, bn] = await Promise.all([loadWhatsNew('en'), loadWhatsNew('bn')]);
    expect(bn.locale).toBe('bn');
    const versions = en.releases.map((r) => r.version);
    expect(versions.length).toBeGreaterThan(0);
    expect(bn.releases.map((r) => r.version)).toEqual(versions);
    expect([...versions].sort((a, b) => compareVersions(b, a))).toEqual(versions);
    for (const r of [...en.releases, ...bn.releases]) expect(r.blocks.length).toBeGreaterThan(0);
    const source = await readFile(
      path.join(process.cwd(), '../../packages/engine/src/version.ts'),
      'utf8',
    );
    const runtime = /RUNTIME_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/.exec(source)?.[1];
    expect(versions[0]).toBe(runtime);
  });
});

describe('WhatsNewDialog', () => {
  const blocks = parseMarkdown('- Receipts print faster');

  function mount(seenVersion: string | null) {
    const { stores, wrapper } = makeWrapper();
    stores.preferences.setState({ seenVersion });
    render(<WhatsNewDialog version="1.1.0" blocks={blocks} />, { wrapper });
    return stores.preferences;
  }

  it('opens after an upgrade and remembers the release when closed', async () => {
    const prefs = mount('1.0.0');
    expect(await screen.findByRole('dialog', { name: /1\.1\.0/ })).toBeTruthy();
    expect(screen.getByText('Receipts print faster')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(prefs.getState().seenVersion).toBe('1.1.0');
  });

  it('stays closed on a device that never saw notes, and remembers this release', async () => {
    const prefs = mount(null);
    await act(() => Promise.resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(prefs.getState().seenVersion).toBe('1.1.0');
  });
});

describe('screenshot helpers', () => {
  it('scales the longer side down to 1600 px and never up', () => {
    expect(fitWithin(3200, 1800)).toEqual({ width: 1600, height: 900 });
    expect(fitWithin(1080, 2400)).toEqual({ width: 720, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('counts decoded bytes of base64', () => {
    expect(base64Bytes(Buffer.from('abcd').toString('base64'))).toBe(4);
    expect(base64Bytes(Buffer.from('abcde').toString('base64'))).toBe(5);
    expect(base64Bytes(Buffer.from('abc').toString('base64'))).toBe(3);
  });
});
