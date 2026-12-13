// `nexus uninstall` (docs/10 §4): stops and removes the containers; the data (volumes, backups,
// .env) stays unless --purge is confirmed by typing the ERP's domain.
import { rmSync } from 'node:fs';

import { Docker } from './docker.js';
import { InstallerError } from './errors.js';
import type { Runner } from './exec.js';
import { type Layout, readEnv, readState } from './layout.js';
import type { Output } from './output.js';
import { removeTimer } from './systemd.js';

export async function uninstall(
  ctx: { layout: Layout; runner: Runner; out: Output },
  purge: boolean,
): Promise<void> {
  const state = readState(ctx.layout);
  const docker = Docker.of(ctx.runner, ctx.layout.dir, readEnv(ctx.layout));
  if (purge) {
    const typed = await ctx.out.ask(
      `This deletes ALL data of ${state.domain} (database, files, backups). Type the domain to confirm: `,
    );
    if (typed.trim() !== state.domain)
      throw new InstallerError('Not confirmed — nothing was deleted');
  }
  await removeTimer(ctx.runner, 'backup');
  await removeTimer(ctx.runner, 'update');
  await docker.must('Stopping the ERP', docker.compose(['down', ...(purge ? ['--volumes'] : [])]));
  if (purge) rmSync(ctx.layout.dir, { recursive: true, force: true });
}
