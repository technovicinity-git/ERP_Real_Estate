import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { readBackup } from '../../src/usage.js';

const dir = mkdtempSync(path.join(tmpdir(), 'agent-backup-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const now = new Date('2026-12-14T03:00:00Z');

function file(status: unknown): string {
  const f = path.join(dir, `${Math.random()}.json`);
  writeFileSync(f, typeof status === 'string' ? status : JSON.stringify(status));
  return f;
}

const good = {
  schema: 1,
  lastBackup: { id: 'x', at: '2026-12-13T20:05:00.000Z', ok: true },
  lastSuccessAt: '2026-12-13T20:05:00.000Z',
  offsite: { id: 'x', at: '2026-12-13T20:07:00.000Z', ok: true },
  restoreTest: { id: 'x', at: '2026-12-10T20:09:00.000Z', ok: true },
};

describe('heartbeat lastBackup from the host status file (P9-07)', () => {
  it('reports a good nightly backup', async () => {
    expect(await readBackup(file(good), now)).toEqual({
      lastBackup: { at: '2026-12-13T20:05:00.000Z', ok: true },
    });
  });

  it('a failed backup, offsite copy or restore test is a failed backup', async () => {
    for (const bad of [
      { ...good, lastBackup: { ...good.lastBackup, ok: false } },
      { ...good, offsite: { ...good.offsite, ok: false } },
      { ...good, restoreTest: { ...good.restoreTest, ok: false } },
    ])
      expect((await readBackup(file(bad), now)).lastBackup?.ok).toBe(false);
  });

  it('no successful backup for 36 hours counts as failed (the timer stopped)', async () => {
    const old = { ...good, lastSuccessAt: '2026-12-12T14:00:00.000Z' };
    expect((await readBackup(file(old), now)).lastBackup?.ok).toBe(false);
  });

  it('no file, a broken file or no backup yet sends nothing', async () => {
    expect(await readBackup(null, now)).toEqual({});
    expect(await readBackup(path.join(dir, 'missing.json'), now)).toEqual({});
    expect(await readBackup(file('{not json'), now)).toEqual({});
    expect(await readBackup(file({ schema: 1, lastBackup: null }), now)).toEqual({});
  });
});
