// Encryption of offsite backup copies (docs/10 §6, 09 §5 "backups encrypted when sent offsite";
// P9-07). In-house, Node crypto only:
//   file   = header ‖ chunk₀ ‖ chunk₁ ‖ … ‖ chunkₙ₋₁        (n ≥ 1; an empty file has one empty chunk)
//   header = "NXBK1\n" ‖ salt (16 random bytes)
//   key    = HKDF-SHA256(backup key, salt, "nexus-backup-v1")  — a fresh key per file
//   chunkᵢ = AES-256-GCM(key, nonce = i as 11-byte big-endian ‖ last-flag, 64 KiB of the file) ‖ tag
// The last-flag in the nonce makes a copy cut at a chunk boundary fail to decrypt, the tag makes
// any changed byte fail. Every chunk can be encrypted on its own, so a large archive is uploaded
// in parts straight from the backup file — no encrypted copy on the server's disk.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';
import { Transform, type TransformCallback } from 'node:stream';

import { InstallerError } from './errors.js';

const MAGIC = Buffer.from('NXBK1\n');
const SALT_BYTES = 16;
export const HEADER_BYTES = MAGIC.length + SALT_BYTES;
export const CHUNK = 64 * 1024;
const TAG = 16;
export const SEALED_CHUNK = CHUNK + TAG;

/** A new backup key: 32 random bytes, base64url (kept by the client, 10 §6). */
export const newBackupKey = (): string => randomBytes(32).toString('base64url');

function masterKey(key: string): Buffer {
  const k = Buffer.from(key, 'base64url');
  if (k.length !== 32) throw new InstallerError('The backup key must be 32 bytes, base64url');
  return k;
}

const fileKey = (master: Buffer, salt: Buffer) =>
  Buffer.from(hkdfSync('sha256', master, salt, 'nexus-backup-v1', 32));

function nonce(index: number, last: boolean): Buffer {
  const n = Buffer.alloc(12);
  n.writeBigUInt64BE(BigInt(index), 3);
  n[11] = last ? 1 : 0;
  return n;
}

export const chunkCount = (size: number): number => Math.max(1, Math.ceil(size / CHUNK));
export const sealedSize = (size: number): number => HEADER_BYTES + size + TAG * chunkCount(size);

function seal(key: Buffer, index: number, last: boolean, plain: Buffer): Buffer {
  const c = createCipheriv('aes-256-gcm', key, nonce(index, last), { authTagLength: TAG });
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
}

/**
 * Encrypts a file in pieces: `piece(from, to)` returns the sealed chunks [from, to) — with the
 * header in front of chunk 0 — so a multipart upload can send each part as it is made.
 */
export function sealFile(key: string, file: string, size: number) {
  const salt = randomBytes(SALT_BYTES);
  const k = fileKey(masterKey(key), salt);
  const total = chunkCount(size);
  return {
    total,
    size: sealedSize(size),
    piece(from: number, to: number): Buffer {
      const fd = openSync(file, 'r');
      try {
        const out: Buffer[] = from === 0 ? [MAGIC, salt] : [];
        const buf = Buffer.alloc(CHUNK);
        for (let i = from; i < Math.min(to, total); i++) {
          const read = readSync(fd, buf, 0, CHUNK, i * CHUNK);
          out.push(seal(k, i, i === total - 1, buf.subarray(0, read)));
        }
        return Buffer.concat(out);
      } finally {
        closeSync(fd);
      }
    },
  };
}

/** Decrypts a sealed stream; fails on a wrong key, a changed byte or a missing end. */
export class OpenStream extends Transform {
  private buf = Buffer.alloc(0);
  private key: Buffer | null = null;
  private index = 0;

  constructor(private readonly backupKey: string) {
    super();
  }

  private open(chunk: Buffer, last: boolean): Buffer {
    const d = createDecipheriv('aes-256-gcm', this.key!, nonce(this.index, last), {
      authTagLength: TAG,
    });
    d.setAuthTag(chunk.subarray(chunk.length - TAG));
    try {
      const plain = Buffer.concat([d.update(chunk.subarray(0, chunk.length - TAG)), d.final()]);
      this.index++;
      return plain;
    } catch {
      throw new InstallerError(
        this.index === 0
          ? 'The backup cannot be decrypted: wrong backup key, or the copy is damaged'
          : 'The backup copy is damaged or incomplete',
      );
    }
  }

  override _transform(data: Buffer, _enc: BufferEncoding, done: TransformCallback): void {
    try {
      this.buf = Buffer.concat([this.buf, data]);
      if (!this.key) {
        if (this.buf.length < HEADER_BYTES) return done();
        if (!this.buf.subarray(0, MAGIC.length).equals(MAGIC))
          throw new InstallerError('Not a Nexus backup copy');
        this.key = fileKey(
          masterKey(this.backupKey),
          this.buf.subarray(MAGIC.length, HEADER_BYTES),
        );
        this.buf = this.buf.subarray(HEADER_BYTES);
      }
      // Keep the newest full chunk back: only the end of the stream says which one is last.
      while (this.buf.length > SEALED_CHUNK) {
        this.push(this.open(this.buf.subarray(0, SEALED_CHUNK), false));
        this.buf = this.buf.subarray(SEALED_CHUNK);
      }
      done();
    } catch (error) {
      done(error as Error);
    }
  }

  override _flush(done: TransformCallback): void {
    try {
      if (!this.key || this.buf.length < TAG)
        throw new InstallerError('The backup copy is damaged or incomplete');
      this.push(this.open(this.buf, true));
      done();
    } catch (error) {
      done(error as Error);
    }
  }
}
