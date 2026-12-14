// docker / docker compose for the install folder. The compose project is `nexus` by default
// (COMPOSE_PROJECT_NAME in .env, e.g. a staging install next to production), so volumes are
// `<project>_<name>`.
import { InstallerError } from './errors.js';
import { type Runner, type RunOptions, type RunResult, tail } from './exec.js';

export const PROJECT = 'nexus';
/** The app services an update stops and restarts; the proxy keeps serving the maintenance page. */
export const APP_SERVICES = ['api', 'worker', 'web', 'agent', 'pgbouncer'] as const;

export interface ServiceState {
  service: string;
  state: string;
  health: string;
  exitCode: number;
}

export class Docker {
  constructor(
    readonly runner: Runner,
    readonly dir: string,
    /** Compose project (COMPOSE_PROJECT_NAME of the install): names containers and volumes. */
    readonly project: string = PROJECT,
  ) {}

  static of(runner: Runner, dir: string, env: { get(key: string): string | undefined }): Docker {
    return new Docker(runner, dir, env.get('COMPOSE_PROJECT_NAME') || PROJECT);
  }

  docker(args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    return this.runner.run('docker', args, { cwd: this.dir, ...options });
  }

  compose(args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    return this.docker(
      ['compose', '--project-directory', this.dir, '-p', this.project, ...args],
      options,
    );
  }

  /** Runs and throws a readable error when the command fails. */
  async must(what: string, result: Promise<RunResult>): Promise<RunResult> {
    const r = await result;
    if (r.code !== 0) throw new InstallerError(`${what} failed:\n${tail(r.stderr || r.stdout)}`);
    return r;
  }

  /** A one-shot job (`docker compose run --rm --no-deps <service> …`). */
  runJob(
    service: string,
    args: readonly string[] = [],
    env: Record<string, string> = {},
    options: RunOptions = {},
  ): Promise<RunResult> {
    const envFlags = Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
    return this.compose(['run', '--rm', '--no-deps', '-T', ...envFlags, service, ...args], options);
  }

  up(services: readonly string[] = [], waitSeconds = 180): Promise<RunResult> {
    return this.compose([
      'up',
      '-d',
      '--remove-orphans',
      '--wait',
      '--wait-timeout',
      String(waitSeconds),
      ...services,
    ]);
  }

  stop(services: readonly string[]): Promise<RunResult> {
    return this.compose(['stop', ...services]);
  }

  exec(service: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    return this.compose(['exec', '-T', service, ...args], options);
  }

  /** Every container of the project with its state and health. */
  async ps(): Promise<ServiceState[]> {
    const r = await this.compose(['ps', '--all', '--format', 'json']);
    if (r.code !== 0) return [];
    const text = r.stdout.trim();
    if (!text) return [];
    // Older compose prints one array, newer one object per line.
    const rows = (
      text.startsWith('[')
        ? JSON.parse(text)
        : text.split('\n').map((l) => JSON.parse(l) as unknown)
    ) as { Service: string; State: string; Health?: string; ExitCode?: number }[];
    return rows.map((r) => ({
      service: r.Service,
      state: r.State,
      health: r.Health ?? '',
      exitCode: r.ExitCode ?? 0,
    }));
  }

  volume(name: string): string {
    return `${this.project}_${name}`;
  }
}

/** Parses `@@nexus-result <json>` — the line agent machine commands print. */
export function agentResult<T>(stdout: string): T | null {
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.startsWith('@@nexus-result '));
  return line ? (JSON.parse(line.slice('@@nexus-result '.length)) as T) : null;
}
