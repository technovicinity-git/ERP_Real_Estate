// Command-line arguments: `nexus <command> [positional…] [--flag value | --switch]`.
export interface Args {
  command: string | undefined;
  positional: string[];
  flags: Map<string, string | true>;
}

/** Flags that never take a value. */
const SWITCHES = new Set([
  'yes',
  'dev',
  'auto',
  'purge',
  'skip-checks',
  'no-install-docker',
  'no-timer',
  'json',
  'help',
  'insecure-registry',
  'offsite',
  'verify',
  'virtual-host',
  'verify-backup',
  'pgbouncer',
]);

export function parseArgs(argv: readonly string[]): Args {
  const flags = new Map<string, string | true>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') continue;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (eq > 0) flags.set(name, a.slice(eq + 1));
      else if (SWITCHES.has(name) || i + 1 >= argv.length || argv[i + 1]!.startsWith('--'))
        flags.set(name, true);
      else flags.set(name, argv[++i]!);
    } else positional.push(a);
  }
  const [command, ...rest] = positional;
  return { command, positional: rest, flags };
}

export const flag = (args: Args, name: string): string | undefined => {
  const v = args.flags.get(name);
  return typeof v === 'string' ? v : undefined;
};

export const has = (args: Args, name: string): boolean => args.flags.has(name);
