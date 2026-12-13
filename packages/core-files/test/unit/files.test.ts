// P1-08 file building blocks: type sniffing (allowed types, mismatches, script carriers), safe
// names, signed links, the clamd client (against a fake clamd) and the local storage driver
// (containment, streaming size limit, no leftovers) — the contract an S3 driver must meet too.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ClamdScanner, NoScanner, parseReply } from '../../src/scanner.js';
import { FileLinkSigner } from '../../src/signing.js';
import { assertFileType, normaliseType, sanitiseFileName } from '../../src/sniff.js';
import { LocalStorageDriver, type StorageDriver, storageKey } from '../../src/storage.js';

const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p) : Buffer.from(p))));
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('assertFileType', () => {
  it.each([
    ['application/pdf', bytes('%PDF-1.7\n')],
    ['image/png', bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])],
    ['image/jpeg', bytes([0xff, 0xd8, 0xff, 0xe0])],
    ['image/gif', bytes('GIF89a....')],
    ['image/webp', bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 ')],
    [DOCX, bytes([0x50, 0x4b, 0x03, 0x04], '....[Content_Types].xml')],
    ['text/csv', bytes('name,amount\nরহিম,1200.50\n')],
    ['text/plain; charset=utf-8', bytes('hello')],
  ])('accepts %s', (type, head) => {
    expect(assertFileType(type, head)).toBe(normaliseType(type));
  });

  it.each([
    ['application/x-msdownload', bytes('MZ\x90\x00'), 'type_not_allowed'],
    ['application/pdf', bytes('MZ\x90\x00 renamed.exe'), 'type_mismatch'],
    ['text/plain', bytes('<!DOCTYPE html><script>alert(1)</script>'), 'type_mismatch'],
    ['text/plain', bytes('  <svg onload=alert(1)>'), 'type_mismatch'],
    ['image/svg+xml', bytes('<svg/>'), 'type_not_allowed'],
    ['text/html', bytes('<html>'), 'type_not_allowed'],
    ['text/csv', bytes([0x61, 0, 0x62]), 'type_mismatch'],
    ['text/plain', bytes([0xc3, 0x28]), 'type_mismatch'],
    [DOCX, bytes([0x50, 0x4b, 0x03, 0x04], 'not office'), 'type_mismatch'],
    ['application/pdf', Buffer.alloc(0), 'empty'],
    [undefined, bytes('%PDF-'), 'type_not_allowed'],
  ])('refuses %s (%s)', (type, head, code) => {
    expect(() => assertFileType(type, head)).toThrow(
      expect.objectContaining({ details: [expect.objectContaining({ code })] }),
    );
  });

  it('a multi-byte character cut at the end of the head is still text', () => {
    const text = Buffer.from('দলিল');
    expect(assertFileType('text/plain', text.subarray(0, text.length - 1))).toBe('text/plain');
  });
});

describe('sanitiseFileName', () => {
  it.each([
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\x\\deed.pdf', 'deed.pdf'],
    ['..hidden', 'hidden'],
    ['a\u0000b<c>.pdf', 'abc.pdf'],
    ['', 'file'],
    [undefined, 'file'],
    ['দলিল ২০২৬.pdf', 'দলিল ২০২৬.pdf'],
  ])('%j → %j', (input, output) => {
    expect(sanitiseFileName(input)).toBe(output);
  });

  it('is at most 200 characters', () => {
    expect(sanitiseFileName('x'.repeat(500))).toHaveLength(200);
  });
});

describe('FileLinkSigner', () => {
  const signer = new FileLinkSigner(Buffer.alloc(32, 7));
  const link = { fileId: 'f1', userId: 'u1', disposition: 'attachment' as const, exp: 1000 };
  const sig = signer.sign(link);

  it('verifies its own signature until it expires', () => {
    expect(signer.verify(link, sig, 999)).toBe(true);
    expect(signer.verify(link, sig, 1000)).toBe(true);
    expect(signer.verify(link, sig, 1001)).toBe(false);
  });

  it.each([
    [{ fileId: 'f2' }],
    [{ userId: 'u2' }],
    [{ disposition: 'inline' as const }],
    [{ exp: 2000 }],
  ])('refuses a changed %j', (change) => {
    expect(signer.verify({ ...link, ...change }, sig, 0)).toBe(false);
  });

  it('refuses a tampered signature and another key', () => {
    expect(signer.verify(link, `${sig.slice(0, -1)}A`, 0)).toBe(false);
    expect(signer.verify(link, 'short', 0)).toBe(false);
    expect(new FileLinkSigner(Buffer.alloc(32, 8)).verify(link, sig, 0)).toBe(false);
  });
});

describe('ClamdScanner', () => {
  let server: Server;
  let port = 0;
  let mode: 'ok' | 'found' | 'error' | 'silent' = 'ok';
  const received: Buffer[] = [];

  beforeAll(async () => {
    // allowHalfOpen: like clamd, keep the socket open after the client ends its stream.
    server = createServer({ allowHalfOpen: true }, (socket) => {
      const chunks: Buffer[] = [];
      socket.on('data', (d: Buffer) => {
        chunks.push(d);
        const all = Buffer.concat(chunks);
        // Done when the stream ends with a zero-length chunk.
        if (all.length >= 14 && all.subarray(-4).equals(Buffer.alloc(4))) {
          received.push(all);
          if (mode === 'silent') return;
          const reply =
            mode === 'ok'
              ? 'stream: OK\0'
              : mode === 'found'
                ? 'stream: Eicar-Test-Signature FOUND\0'
                : 'INSTREAM size limit exceeded. ERROR\0';
          socket.end(reply);
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as { port: number }).port;
  });

  afterAll(() => {
    server.close();
  });

  it('streams the file in INSTREAM chunks and reads OK / FOUND / ERROR', async () => {
    const scanner = new ClamdScanner('127.0.0.1', port, 2000);
    mode = 'ok';
    expect(await scanner.scan(Readable.from([Buffer.from('hello')]))).toEqual({ status: 'clean' });
    const sent = received.at(-1)!;
    expect(sent.subarray(0, 10).toString()).toBe('zINSTREAM\0');
    expect(sent.readUInt32BE(10)).toBe(5);
    expect(sent.subarray(14, 19).toString()).toBe('hello');
    mode = 'found';
    expect(await scanner.scan(Readable.from([Buffer.from('X5O!P%@AP')]))).toEqual({
      status: 'infected',
      signature: 'Eicar-Test-Signature',
    });
    mode = 'error';
    expect((await scanner.scan(Readable.from([Buffer.from('x')]))).status).toBe('error');
  });

  it('reports a timeout and an unreachable clamd as errors', async () => {
    mode = 'silent';
    const slow = await new ClamdScanner('127.0.0.1', port, 200).scan(
      Readable.from([Buffer.from('x')]),
    );
    expect(slow).toEqual({ status: 'error', message: 'clamd timed out' });
    const down = await new ClamdScanner('127.0.0.1', 1, 500).scan(
      Readable.from([Buffer.from('x')]),
    );
    expect(down.status).toBe('error');
  });

  it('parses replies; without a scanner files are unscanned', async () => {
    expect(parseReply('')).toEqual({ status: 'error', message: 'No answer from clamd' });
    expect(await new NoScanner().scan()).toEqual({ status: 'unscanned' });
  });
});

/** The contract every storage driver meets (local now, S3 later). */
function storageContract(
  name: string,
  make: () => { driver: StorageDriver; leftovers: () => string[] },
) {
  describe(`${name} storage contract`, () => {
    const tenant = '0190f5a2-0000-7000-8000-0000000000aa';
    const key = (n: number) =>
      storageKey(
        tenant,
        `0190f5a2-0000-7000-8000-${String(n).padStart(12, '0')}`,
        new Date('2026-12-04'),
      );

    it('stores, reads back, reports size and SHA-256, deletes', async () => {
      const { driver } = make();
      const stored = await driver.put(
        key(1),
        Readable.from([Buffer.from('abc'), Buffer.from('def')]),
        100,
      );
      expect(stored).toEqual({
        size: 6,
        sha256: 'bef57ec7f53a6d40beb640a780a639c83bc29ac8a9816f1fc6c5c6dcd93c4721',
      });
      expect(await driver.exists(key(1))).toBe(true);
      const chunks: Buffer[] = [];
      for await (const c of await driver.get(key(1))) chunks.push(c as Buffer);
      expect(Buffer.concat(chunks).toString()).toBe('abcdef');
      await driver.delete(key(1));
      expect(await driver.exists(key(1))).toBe(false);
      await driver.delete(key(1)); // deleting twice is fine
    });

    it('stops at the size limit while streaming and leaves nothing behind', async () => {
      const { driver, leftovers } = make();
      const big = Readable.from(Array.from({ length: 10 }, () => Buffer.alloc(1000, 1)));
      await expect(driver.put(key(2), big, 2500)).rejects.toMatchObject({
        details: [expect.objectContaining({ code: 'too_big' })],
      });
      expect(await driver.exists(key(2))).toBe(false);
      expect(leftovers()).toEqual([]);
    });

    it('refuses keys it didn’t generate (no path tricks)', async () => {
      const { driver } = make();
      for (const bad of ['../etc/passwd', `${tenant}/2026/12/../../x`, 'a/b', '']) {
        await expect(driver.put(bad, Readable.from([Buffer.from('x')]), 10)).rejects.toThrow();
        await expect(driver.get(bad)).rejects.toThrow();
      }
    });
  });
}

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});
storageContract('local', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'nexus-files-'));
  roots.push(root);
  const leftovers = () =>
    (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.part'));
  return { driver: new LocalStorageDriver(root), leftovers };
});
