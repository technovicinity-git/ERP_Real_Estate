// A scripted Runner: records every command and answers from a handler; output files are created
// like docker would (dumps and archives).
import { writeFileSync } from 'node:fs';

import type { Runner, RunOptions, RunResult } from '../../src/exec.js';
import type { Output } from '../../src/output.js';

export interface Call {
  command: string;
  args: string[];
  line: string;
  options: RunOptions;
}

export type Handler = (call: Call) => Partial<RunResult> | undefined;

export class FakeRunner implements Runner {
  calls: Call[] = [];
  constructor(private handler: Handler = () => undefined) {}

  on(handler: Handler): this {
    this.handler = handler;
    return this;
  }

  run(command: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    const call: Call = { command, args: [...args], line: [command, ...args].join(' '), options };
    this.calls.push(call);
    const answer = this.handler(call) ?? {};
    if (options.outputFile && (answer.code ?? 0) === 0)
      writeFileSync(options.outputFile, `fake output of ${call.line}`);
    return Promise.resolve({ code: 0, stdout: '', stderr: '', ...answer });
  }

  /** Index of the first call whose command line contains every fragment. */
  index(...fragments: string[]): number {
    return this.calls.findIndex((c) => fragments.every((f) => c.line.includes(f)));
  }

  has(...fragments: string[]): boolean {
    return this.index(...fragments) >= 0;
  }
}

export class SilentOutput implements Output {
  lines: string[] = [];
  constructor(private readonly answers: { confirm?: boolean; ask?: string } = {}) {}
  step(t: string) {
    this.lines.push(`step ${t}`);
  }
  ok(t: string) {
    this.lines.push(`ok ${t}`);
  }
  warn(t: string) {
    this.lines.push(`warn ${t}`);
  }
  info(t: string) {
    this.lines.push(`info ${t}`);
  }
  error(t: string) {
    this.lines.push(`error ${t}`);
  }
  confirm() {
    return Promise.resolve(this.answers.confirm ?? false);
  }
  ask() {
    return Promise.resolve(this.answers.ask ?? '');
  }
}

/** Docker answers of a healthy host. */
export const healthyDocker: Handler = (c) => {
  if (c.line.includes('version --format')) return { stdout: '27.3.1' };
  if (c.line.includes('compose version')) return { stdout: '2.29.7' };
  if (c.line.includes('run --rm --no-deps -T') && c.line.includes(' seed'))
    return { stdout: 'Tenant created\nAdmin password (shown once): Xy7-secret-PW\n' };
  return undefined;
};
