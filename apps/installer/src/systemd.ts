// The server's timers (systemd, times in Asia/Dhaka, with a random delay so not every client runs
// in the same minute):
//   nexus-backup.timer  02:00 (BACKUP_TIME)  `nexus backup scheduled`  (docs/10 §6, P9-07)
//   nexus-update.timer  03:30                `nexus update --auto`     (docs/10 §5, P9-06)
// Both run on the host — the agent container never gets the Docker socket.
import { copyFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Runner } from './exec.js';

const UNIT_DIR = '/etc/systemd/system';
export const INSTALLED_BINARY = '/usr/local/bin/nexus';
export const DEFAULT_BACKUP_TIME = '02:00';

export type TimerName = 'update' | 'backup';

/** The binary itself when it runs as a single executable (not `node cli.js`). */
export function selfBinary(): string | null {
  const exe = path.basename(process.execPath).toLowerCase();
  return exe === 'node' || exe === 'node.exe' ? null : process.execPath;
}

export function validTime(time: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

export function timerUnits(name: TimerName, dir: string, binary: string, time?: string) {
  const spec =
    name === 'update'
      ? {
          what: 'update check',
          command: `update --auto --dir ${dir}`,
          at: '03:30',
          delay: '45min',
        }
      : {
          what: 'backup',
          command: `backup scheduled --dir ${dir}`,
          at: time ?? DEFAULT_BACKUP_TIME,
          delay: '20min',
        };
  return {
    service: [
      '[Unit]',
      `Description=Nexus ERP ${spec.what}`,
      'After=docker.service network-online.target',
      'Wants=network-online.target',
      '',
      '[Service]',
      'Type=oneshot',
      `ExecStart=${binary} ${spec.command}`,
      '',
    ].join('\n'),
    timer: [
      '[Unit]',
      `Description=Daily Nexus ERP ${spec.what}`,
      '',
      '[Timer]',
      `OnCalendar=*-*-* ${spec.at}:00 Asia/Dhaka`,
      `RandomizedDelaySec=${spec.delay}`,
      'Persistent=true',
      '',
      '[Install]',
      'WantedBy=timers.target',
      '',
    ].join('\n'),
  };
}

const DETAIL: Record<TimerName, (time?: string) => string> = {
  update: () => 'Updates are checked every night at 03:30 (Asia/Dhaka)',
  backup: (t) => `Backups run every night at ${t ?? DEFAULT_BACKUP_TIME} (Asia/Dhaka)`,
};

export async function installTimer(
  runner: Runner,
  name: TimerName,
  opts: { dir: string; binary?: string | undefined; time?: string | undefined },
): Promise<{ ok: boolean; detail: string }> {
  if (process.platform !== 'linux' || !existsSync(UNIT_DIR))
    return {
      ok: false,
      detail: `No systemd here: run \`nexus ${name === 'update' ? 'update' : 'backup scheduled'}\` from cron`,
    };
  const self = opts.binary ?? selfBinary();
  if (!self) return { ok: false, detail: 'Not running as the nexus binary: no timer installed' };
  if (path.resolve(self) !== INSTALLED_BINARY) copyFileSync(self, INSTALLED_BINARY);
  const units = timerUnits(name, opts.dir, INSTALLED_BINARY, opts.time);
  writeFileSync(path.join(UNIT_DIR, `nexus-${name}.service`), units.service);
  writeFileSync(path.join(UNIT_DIR, `nexus-${name}.timer`), units.timer);
  await runner.run('systemctl', ['daemon-reload']);
  const r = await runner.run('systemctl', ['enable', '--now', `nexus-${name}.timer`]);
  return r.code === 0
    ? { ok: true, detail: DETAIL[name](opts.time) }
    : { ok: false, detail: `The ${name} timer could not be enabled` };
}

export async function removeTimer(runner: Runner, name: TimerName): Promise<void> {
  if (!existsSync(path.join(UNIT_DIR, `nexus-${name}.timer`))) return;
  await runner.run('systemctl', ['disable', '--now', `nexus-${name}.timer`]);
  rmSync(path.join(UNIT_DIR, `nexus-${name}.timer`), { force: true });
  rmSync(path.join(UNIT_DIR, `nexus-${name}.service`), { force: true });
  await runner.run('systemctl', ['daemon-reload']);
}
