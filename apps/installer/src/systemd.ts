// The daily update check (docs/10 §5, P9-06): a systemd timer runs `nexus update --auto` at night
// (Asia/Dhaka) with a random delay, so not every client updates in the same minute. Updates run
// on the host — the agent container never gets the Docker socket.
import { copyFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Runner } from './exec.js';

const UNIT_DIR = '/etc/systemd/system';
export const INSTALLED_BINARY = '/usr/local/bin/nexus';

/** The binary itself when it runs as a single executable (not `node cli.js`). */
export function selfBinary(): string | null {
  const exe = path.basename(process.execPath).toLowerCase();
  return exe === 'node' || exe === 'node.exe' ? null : process.execPath;
}

export function timerUnits(dir: string, binary: string) {
  return {
    service: [
      '[Unit]',
      'Description=Nexus ERP update check',
      'After=docker.service network-online.target',
      'Wants=network-online.target',
      '',
      '[Service]',
      'Type=oneshot',
      `ExecStart=${binary} update --auto --dir ${dir}`,
      '',
    ].join('\n'),
    timer: [
      '[Unit]',
      'Description=Daily Nexus ERP update check',
      '',
      '[Timer]',
      'OnCalendar=*-*-* 03:30:00 Asia/Dhaka',
      'RandomizedDelaySec=45min',
      'Persistent=true',
      '',
      '[Install]',
      'WantedBy=timers.target',
      '',
    ].join('\n'),
  };
}

export async function installTimer(
  runner: Runner,
  opts: { dir: string; binary?: string | undefined },
): Promise<{ ok: boolean; detail: string }> {
  if (process.platform !== 'linux' || !existsSync(UNIT_DIR))
    return { ok: false, detail: 'No systemd here: run `nexus update` yourself, or from cron' };
  const self = opts.binary ?? selfBinary();
  if (!self) return { ok: false, detail: 'Not running as the nexus binary: no timer installed' };
  if (path.resolve(self) !== INSTALLED_BINARY) copyFileSync(self, INSTALLED_BINARY);
  const units = timerUnits(opts.dir, INSTALLED_BINARY);
  writeFileSync(path.join(UNIT_DIR, 'nexus-update.service'), units.service);
  writeFileSync(path.join(UNIT_DIR, 'nexus-update.timer'), units.timer);
  await runner.run('systemctl', ['daemon-reload']);
  const r = await runner.run('systemctl', ['enable', '--now', 'nexus-update.timer']);
  return r.code === 0
    ? { ok: true, detail: 'Updates are checked every night at 03:30 (Asia/Dhaka)' }
    : { ok: false, detail: 'The update timer could not be enabled; run `nexus update` yourself' };
}

export async function removeTimer(runner: Runner): Promise<void> {
  if (!existsSync(path.join(UNIT_DIR, 'nexus-update.timer'))) return;
  await runner.run('systemctl', ['disable', '--now', 'nexus-update.timer']);
  rmSync(path.join(UNIT_DIR, 'nexus-update.timer'), { force: true });
  rmSync(path.join(UNIT_DIR, 'nexus-update.service'), { force: true });
  await runner.run('systemctl', ['daemon-reload']);
}
