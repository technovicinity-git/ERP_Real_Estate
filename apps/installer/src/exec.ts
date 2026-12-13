// Running host commands (docker, systemctl…). Everything goes through `Runner` so tests can
// script the answers; output is captured, or streamed to/from files for backups (dumps never
// pass through memory).
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';

export interface RunOptions {
  /** Text written to stdin (e.g. a registry token for `--password-stdin`). */
  input?: string;
  /** A file streamed to stdin (restores). */
  inputFile?: string;
  /** Stdout goes to this file (mode 0600) instead of memory (dumps, archives). */
  outputFile?: string;
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface Runner {
  run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult>;
}

const MAX_CAPTURE = 4 * 1024 * 1024;

export class ProcessRunner implements Runner {
  run(command: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    return new Promise((resolve) => {
      const child = spawn(command, args, {
        cwd: options.cwd,
        env: { ...process.env, ...options.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      const done = (result: RunResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = options.timeoutMs
        ? setTimeout(() => {
            child.kill('SIGTERM');
            done({
              code: 124,
              stdout,
              stderr: `${stderr}\nTimed out after ${options.timeoutMs} ms`,
            });
          }, options.timeoutMs)
        : undefined;
      if (options.outputFile) {
        child.stdout.pipe(createWriteStream(options.outputFile, { mode: 0o600 }));
      } else {
        child.stdout.on('data', (d: Buffer) => {
          if (stdout.length < MAX_CAPTURE) stdout += d.toString('utf8');
        });
      }
      child.stderr.on('data', (d: Buffer) => {
        if (stderr.length < MAX_CAPTURE) stderr += d.toString('utf8');
      });
      child.on('error', (error) => done({ code: 127, stdout, stderr: error.message }));
      child.on('close', (code) => {
        // Let a file stream flush before the caller reads the file.
        setImmediate(() => done({ code: code ?? 1, stdout, stderr }));
      });
      if (options.inputFile) createReadStream(options.inputFile).pipe(child.stdin);
      else child.stdin.end(options.input ?? '');
    });
  }
}

/** The last lines of a command's error output, for messages. */
export const tail = (text: string, lines = 12): string =>
  text.trim().split(/\r?\n/).slice(-lines).join('\n');
