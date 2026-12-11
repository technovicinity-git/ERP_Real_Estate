// Install fingerprint (docs/05 §3.2): sha256(install_id + machine-id + DB system identifier +
// primary domain). In containers the machine-id is the HOST's /etc/machine-id, bind-mounted
// read-only by the installer. Each factor is normalized so whitespace/case can't change it.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface FingerprintFactors {
  installId: string;
  machineId: string;
  dbIdentity: string;
  domain: string;
}

export function fingerprint(f: FingerprintFactors): string {
  const parts = [f.installId, f.machineId, f.dbIdentity, f.domain].map((p) =>
    p.trim().toLowerCase(),
  );
  return `sha256:${createHash('sha256').update(parts.join('\n')).digest('hex')}`;
}

/** The host machine id (`MACHINE_ID_FILE`, default /etc/machine-id); `dev-machine` if absent. */
export function readMachineId(file = process.env['MACHINE_ID_FILE'] ?? '/etc/machine-id'): string {
  try {
    const id = readFileSync(file, 'utf8').trim();
    if (id) return id;
  } catch {
    // Not on Linux (development): a stable placeholder.
  }
  return 'dev-machine';
}

/** The install id kept in the state volume; created once at first install. */
export function readOrCreateInstallId(file: string): string {
  if (existsSync(file)) {
    const id = readFileSync(file, 'utf8').trim();
    if (id) return id;
  }
  const id = `inst_${randomUUID().replace(/-/g, '')}`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${id}\n`, { mode: 0o600 });
  return id;
}
