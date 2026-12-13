// Antivirus (docs/09 §5, P1-08): a pluggable scanner. ClamAV — free, open source, run as its own
// container — through our own client of the clamd INSTREAM protocol over TCP (no npm package).
// Without a scanner files are stored as `unscanned`; `requireScan` refuses uploads instead.
import { connect } from 'node:net';
import type { Readable } from 'node:stream';

export type ScanResult =
  | { status: 'clean' }
  | { status: 'infected'; signature: string }
  | { status: 'unscanned' }
  | { status: 'error'; message: string };

export interface Scanner {
  readonly enabled: boolean;
  scan(content: Readable): Promise<ScanResult>;
}

export class NoScanner implements Scanner {
  readonly enabled = false;
  scan(): Promise<ScanResult> {
    return Promise.resolve({ status: 'unscanned' });
  }
}

const CHUNK = 64 * 1024;

/** clamd over TCP: `zINSTREAM\0`, then <uint32 length><bytes>…, then a zero length. */
export class ClamdScanner implements Scanner {
  readonly enabled = true;

  constructor(
    private readonly host: string,
    private readonly port = 3310,
    private readonly timeoutMs = 30_000,
  ) {}

  scan(content: Readable): Promise<ScanResult> {
    return new Promise((resolve) => {
      const socket = connect({ host: this.host, port: this.port });
      let reply = '';
      let settled = false;
      const done = (result: ScanResult) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        content.destroy();
        resolve(result);
      };
      socket.setTimeout(this.timeoutMs, () =>
        done({ status: 'error', message: 'clamd timed out' }),
      );
      socket.on('error', (err) => done({ status: 'error', message: err.message }));
      socket.on('data', (data: Buffer) => {
        reply += data.toString('utf8');
      });
      socket.on('end', () => done(parseReply(reply)));
      socket.on('connect', () => {
        void (async () => {
          try {
            socket.write('zINSTREAM\0');
            for await (const chunk of content as AsyncIterable<Buffer>) {
              for (let i = 0; i < chunk.length; i += CHUNK) {
                const part = chunk.subarray(i, i + CHUNK);
                const size = Buffer.alloc(4);
                size.writeUInt32BE(part.length);
                if (!socket.write(Buffer.concat([size, part]))) {
                  await new Promise((r) => socket.once('drain', r));
                }
              }
            }
            socket.end(Buffer.alloc(4)); // zero-length chunk: end of stream
          } catch (err) {
            done({ status: 'error', message: err instanceof Error ? err.message : String(err) });
          }
        })();
      });
    });
  }
}

/** `stream: OK` · `stream: Eicar-Signature FOUND` · `INSTREAM size limit exceeded. ERROR`. */
export function parseReply(raw: string): ScanResult {
  const reply = raw.replace(/\0/g, '').trim();
  if (/^stream: OK$/.test(reply)) return { status: 'clean' };
  const found = /^stream: (.+) FOUND$/.exec(reply);
  if (found) return { status: 'infected', signature: found[1]! };
  return { status: 'error', message: reply || 'No answer from clamd' };
}
