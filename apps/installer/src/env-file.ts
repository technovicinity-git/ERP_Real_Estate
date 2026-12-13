// The install's `.env` (read by docker compose). Only machine-written values go in: generated
// secrets, image references, the domain — names typed by people are passed to one-shot jobs
// directly and never stored, so quoting rules can't bite.
import { randomBytes } from 'node:crypto';

import { InstallerError } from './errors.js';

type Line = { key: string; value: string } | { raw: string };

const SAFE_VALUE = /^[\w.@:/+=,-]*$/;
const KEY = /^[A-Z][A-Z0-9_]*$/;

export class EnvFile {
  private constructor(private readonly lines: Line[]) {}

  static parse(text: string): EnvFile {
    const lines: Line[] = text
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((raw) => {
        const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(raw);
        if (!m) return { raw };
        let value = m[2]!;
        if (/^'.*'$/.test(value) || /^".*"$/.test(value)) value = value.slice(1, -1);
        return { key: m[1]!, value };
      });
    while (lines.length && 'raw' in lines.at(-1)! && (lines.at(-1) as { raw: string }).raw === '')
      lines.pop();
    return new EnvFile(lines);
  }

  static empty(): EnvFile {
    return new EnvFile([]);
  }

  get(key: string): string | undefined {
    for (const l of this.lines) if ('key' in l && l.key === key) return l.value;
    return undefined;
  }

  require(key: string): string {
    const v = this.get(key);
    if (v === undefined || v === '')
      throw new InstallerError(`${key} is missing from the install's .env`);
    return v;
  }

  set(key: string, value: string): this {
    if (!KEY.test(key)) throw new InstallerError(`Invalid setting name ${key}`);
    if (!SAFE_VALUE.test(value))
      throw new InstallerError(`The value of ${key} has characters .env can't hold safely`);
    const line = this.lines.find((l) => 'key' in l && l.key === key);
    if (line && 'key' in line) line.value = value;
    else this.lines.push({ key, value });
    return this;
  }

  unset(key: string): this {
    const i = this.lines.findIndex((l) => 'key' in l && l.key === key);
    if (i >= 0) this.lines.splice(i, 1);
    return this;
  }

  clone(): EnvFile {
    return EnvFile.parse(this.toString());
  }

  comment(text: string): this {
    this.lines.push({ raw: text ? `# ${text}` : '' });
    return this;
  }

  /** Values to hide in logs and support bundles (secrets and tokens). */
  secrets(): string[] {
    return this.lines
      .filter((l): l is { key: string; value: string } => 'key' in l)
      .filter((l) => /PASSWORD|SECRET|TOKEN|KEY/.test(l.key) && l.value.length >= 8)
      .map((l) => l.value);
  }

  toString(): string {
    return `${this.lines.map((l) => ('key' in l ? `${l.key}=${l.value}` : l.raw)).join('\n')}\n`;
  }
}

/** A random secret safe in URLs and .env files. */
export const secret = (bytes = 24): string => randomBytes(bytes).toString('base64url');
