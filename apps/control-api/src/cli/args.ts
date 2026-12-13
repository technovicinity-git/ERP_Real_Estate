// Command-line options for the control-api CLIs. `pnpm <script> -- --flag x` passes the `--`
// separator through to the script; Node's parseArgs would take it as "positionals follow".
import { parseArgs } from 'node:util';

export function cliOptions<K extends string>(
  names: readonly K[],
  argv: readonly string[] = process.argv.slice(2),
): Partial<Record<K, string>> {
  const { values } = parseArgs({
    args: argv.filter((a) => a !== '--'),
    options: Object.fromEntries(names.map((n) => [n, { type: 'string' as const }])),
    strict: true,
  });
  return values as Partial<Record<K, string>>;
}

/** Exits with a clear message when a required environment variable is missing. */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    process.stderr.write(
      `${name} is not set. Copy the control-plane block (CONTROL_* and CP_* lines) from .env.example into your .env.\n`,
    );
    process.exit(1);
  }
  return value;
}
