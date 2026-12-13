// What the operator sees: numbered steps, results, warnings — and confirmations for the
// destructive commands (restore, purge). Non-interactive runs answer "no" unless --yes.
import { createInterface } from 'node:readline/promises';

export interface Output {
  step(text: string): void;
  ok(text: string): void;
  warn(text: string): void;
  info(text: string): void;
  error(text: string): void;
  confirm(question: string): Promise<boolean>;
  /** Free text typed by the operator (purge asks for the domain). */
  ask(question: string): Promise<string>;
}

export class ConsoleOutput implements Output {
  private n = 0;

  constructor(
    private readonly secrets: () => readonly string[] = () => [],
    private readonly assumeYes = false,
  ) {}

  private mask(text: string): string {
    let out = text;
    for (const s of this.secrets()) out = out.split(s).join('***');
    return out;
  }

  step(text: string) {
    this.n++;
    process.stdout.write(`\n[${this.n}] ${this.mask(text)}\n`);
  }
  ok(text: string) {
    process.stdout.write(`  ✔ ${this.mask(text)}\n`);
  }
  warn(text: string) {
    process.stdout.write(`  ! ${this.mask(text)}\n`);
  }
  info(text: string) {
    process.stdout.write(`${this.mask(text)}\n`);
  }
  error(text: string) {
    process.stderr.write(`✖ ${this.mask(text)}\n`);
  }

  async confirm(question: string): Promise<boolean> {
    if (this.assumeYes) return true;
    if (!process.stdin.isTTY) return false;
    const answer = await this.ask(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  }

  async ask(question: string): Promise<string> {
    if (!process.stdin.isTTY) return '';
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  }
}
