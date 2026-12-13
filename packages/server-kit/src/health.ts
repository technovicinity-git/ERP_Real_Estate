// Liveness and readiness (docs/02 §9, docs/07 §4.9).
//   GET /healthz — the process is up. No dependencies, so a DB outage never restarts it.
//   GET /readyz  — dependencies work; 503 takes the instance out of rotation.
import { Router } from 'express';
import type { Logger } from 'pino';

export const HEALTH_PATHS = new Set(['/healthz', '/readyz']);

/** Resolves when the dependency is usable; rejects (or times out) when it is not. */
export type ReadinessCheck = () => Promise<unknown>;

export type CheckStatus = 'ok' | 'fail';

export interface ReadinessReport {
  ready: boolean;
  checks: Record<string, CheckStatus>;
  shuttingDown: boolean;
}

export class Readiness {
  private readonly checks = new Map<string, ReadinessCheck>();
  private shuttingDown = false;

  constructor(private readonly timeoutMs = 2_000) {}

  register(name: string, check: ReadinessCheck): this {
    this.checks.set(name, check);
    return this;
  }

  /** Called on SIGTERM: report not-ready so the proxy drains traffic before exit. */
  markShuttingDown(): void {
    this.shuttingDown = true;
  }

  async run(log: Logger): Promise<ReadinessReport> {
    if (this.shuttingDown) return { ready: false, checks: {}, shuttingDown: true };
    const entries = await Promise.all(
      [...this.checks].map(async ([name, check]): Promise<[string, CheckStatus]> => {
        try {
          await withTimeout(check(), this.timeoutMs);
          return [name, 'ok'];
        } catch (err) {
          log.warn({ check: name, err }, 'Readiness check failed');
          return [name, 'fail'];
        }
      }),
    );
    const checks = Object.fromEntries(entries);
    return { ready: entries.every(([, s]) => s === 'ok'), checks, shuttingDown: false };
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function healthRouter(readiness: Readiness): Router {
  const router = Router();
  router.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });
  router.get('/readyz', async (req, res) => {
    const report = await readiness.run(req.log);
    res.status(report.ready ? 200 : 503).json({
      status: report.ready ? 'ready' : 'not_ready',
      ...(report.shuttingDown ? { reason: 'shutting_down' } : {}),
      checks: report.checks,
    });
  });
  return router;
}
