// Offsite copies of the backups (docs/10 §6; P9-07): every file of a backup is encrypted with the
// client's backup key (backup-crypto.ts) and uploaded to the client's own S3-compatible bucket as
// `<prefix>/<backup id>/<file>.nxbk`; `meta.json` goes last and marks a complete copy. The bucket
// only ever sees ciphertext. Restore on a new server: `nexus backup fetch <id> --backup-key …`.
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { backupDir, type BackupMeta, verifyBackup } from './backup.js';
import { OpenStream, sealFile } from './backup-crypto.js';
import type { EnvFile } from './env-file.js';
import { InstallerError } from './errors.js';
import type { Layout } from './layout.js';
import { type RetentionPolicy, toKeep } from './retention.js';
import { S3Client, type S3Config } from './s3.js';

/** Sealed chunks per uploaded part (≈ 64 MiB; S3 wants ≥ 5 MiB per part). */
const CHUNKS_PER_PART = 1024;
const SUFFIX = '.nxbk';
const ID_IN_KEY = /^(\d{8}-\d{6}(?:-[a-z0-9-]{1,40})?)$/;

export interface Offsite {
  client: S3Client;
  prefix: string;
  key: string;
  bucket: string;
}

export const OFFSITE_ENV = {
  endpoint: 'BACKUP_S3_ENDPOINT',
  region: 'BACKUP_S3_REGION',
  bucket: 'BACKUP_S3_BUCKET',
  accessKey: 'BACKUP_S3_ACCESS_KEY',
  secretKey: 'BACKUP_S3_SECRET_KEY',
  pathStyle: 'BACKUP_S3_PATH_STYLE',
  prefix: 'BACKUP_S3_PREFIX',
  backupKey: 'BACKUP_ENCRYPTION_KEY',
} as const;

export function offsiteConfig(env: EnvFile): S3Config | null {
  const endpoint = env.get(OFFSITE_ENV.endpoint);
  if (!endpoint) return null;
  return {
    endpoint,
    region: env.get(OFFSITE_ENV.region) || 'us-east-1',
    bucket: env.require(OFFSITE_ENV.bucket),
    accessKey: env.require(OFFSITE_ENV.accessKey),
    secretKey: env.require(OFFSITE_ENV.secretKey),
    pathStyle: env.get(OFFSITE_ENV.pathStyle) !== 'false',
  };
}

export function offsiteOf(env: EnvFile, now?: () => Date): Offsite | null {
  const config = offsiteConfig(env);
  if (!config) return null;
  return {
    client: new S3Client(config, now),
    prefix: (env.get(OFFSITE_ENV.prefix) || `nexus/${env.get('PRIMARY_DOMAIN') ?? 'erp'}`).replace(
      /\/+$/,
      '',
    ),
    key: env.require(OFFSITE_ENV.backupKey),
    bucket: config.bucket,
  };
}

/** Writes and reads back a small encrypted object: the bucket works and the key decrypts it. */
export async function testOffsite(o: Offsite): Promise<void> {
  const probe = `${o.prefix}/.nexus-probe${SUFFIX}`;
  const tmp = path.join(tmpdir(), `nexus-probe-${process.pid}`);
  writeFileSync(tmp, 'nexus offsite probe', { mode: 0o600 });
  try {
    const sealed = sealFile(o.key, tmp, statSync(tmp).size);
    await o.client.put(probe, sealed.piece(0, sealed.total));
    const res = await o.client.get(probe);
    const chunks: Buffer[] = [];
    const opened = Readable.fromWeb(res.body as never).pipe(new OpenStream(o.key));
    for await (const c of opened) chunks.push(c as Buffer);
    if (Buffer.concat(chunks).toString() !== 'nexus offsite probe')
      throw new InstallerError('The backup bucket returned something else than was written');
    await o.client.delete(probe);
  } finally {
    rmSync(tmp, { force: true });
  }
}

async function uploadFile(o: Offsite, objectKey: string, file: string): Promise<void> {
  const sealed = sealFile(o.key, file, statSync(file).size);
  const parts = Math.ceil(sealed.total / CHUNKS_PER_PART);
  await o.client.upload(objectKey, parts, (i) =>
    sealed.piece(i * CHUNKS_PER_PART, (i + 1) * CHUNKS_PER_PART),
  );
}

/** Uploads one local backup; meta.json last, so an interrupted copy is never listed complete. */
export async function uploadBackup(l: Layout, o: Offsite, id: string): Promise<number> {
  const dir = backupDir(l, id);
  const meta = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')) as BackupMeta;
  let bytes = 0;
  for (const name of Object.keys(meta.files)) {
    await uploadFile(o, `${o.prefix}/${id}/${name}${SUFFIX}`, path.join(dir, name));
    bytes += meta.files[name]!.bytes;
  }
  await uploadFile(o, `${o.prefix}/${id}/meta.json${SUFFIX}`, path.join(dir, 'meta.json'));
  return bytes;
}

export interface RemoteBackup {
  id: string;
  complete: boolean;
  bytes: number;
  createdAt: string;
  label: string | null;
}

/** Created-at and label from the id (`YYYYMMDD-HHMMSS[-label]`, UTC). */
function fromId(id: string): Pick<RemoteBackup, 'createdAt' | 'label'> {
  const t = id.slice(0, 15);
  return {
    createdAt: `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(9, 11)}:${t.slice(11, 13)}:${t.slice(13, 15)}.000Z`,
    label: id.length > 16 ? id.slice(16) : null,
  };
}

export async function listRemote(o: Offsite): Promise<RemoteBackup[]> {
  const byId = new Map<string, RemoteBackup>();
  for (const obj of await o.client.list(`${o.prefix}/`)) {
    const rest = obj.key.slice(o.prefix.length + 1);
    const [id, file] = rest.split('/');
    if (!id || !file || !ID_IN_KEY.test(id)) continue;
    const entry = byId.get(id) ?? { id, complete: false, bytes: 0, ...fromId(id) };
    entry.bytes += obj.size;
    if (file === `meta.json${SUFFIX}`) entry.complete = true;
    byId.set(id, entry);
  }
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Deletes remote copies the policy does not keep, and incomplete ones older than a day. */
export async function pruneRemote(
  o: Offsite,
  policy: RetentionPolicy,
  now: Date,
): Promise<string[]> {
  const remote = await listRemote(o);
  const keep = toKeep(
    remote.filter((r) => r.complete),
    policy,
  );
  const doomed = remote.filter((r) =>
    r.complete ? !keep.has(r.id) : now.getTime() - Date.parse(r.createdAt) > 86_400_000,
  );
  for (const r of doomed)
    for (const obj of await o.client.list(`${o.prefix}/${r.id}/`)) await o.client.delete(obj.key);
  return doomed.map((r) => r.id);
}

/** Downloads and decrypts a remote copy into backups/<id>/, then checks every checksum. */
export async function fetchBackup(l: Layout, o: Offsite, id: string): Promise<void> {
  if (!ID_IN_KEY.test(id)) throw new InstallerError(`Not a backup id: ${id}`);
  const dir = path.join(l.backups, id);
  if (existsSync(path.join(dir, 'meta.json')))
    throw new InstallerError(`Backup ${id} is already on this server`, 'See `nexus backup list`.');
  const objects = await o.client.list(`${o.prefix}/${id}/`);
  if (!objects.some((x) => x.key.endsWith(`/meta.json${SUFFIX}`)))
    throw new InstallerError(
      `No complete offsite copy of ${id}`,
      'See `nexus backup offsite list`.',
    );
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    // meta.json last: verifyBackup only trusts a folder that has it.
    const ordered = [...objects].sort((a, b) =>
      a.key.endsWith(`/meta.json${SUFFIX}`) ? 1 : b.key.endsWith(`/meta.json${SUFFIX}`) ? -1 : 0,
    );
    for (const obj of ordered) {
      const name = obj.key.slice(`${o.prefix}/${id}/`.length, -SUFFIX.length);
      if (!/^[\w.-]+$/.test(name)) continue;
      const res = await o.client.get(obj.key);
      await pipeline(
        Readable.fromWeb(res.body as never),
        new OpenStream(o.key),
        createWriteStream(path.join(dir, name), { mode: 0o600 }),
      );
    }
    await verifyBackup(l, id);
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
