// Installing a config package (docs/03 §13, 04 §4, P2-04/05/06, P3-13). Run by the agent or the
// `meta:apply` CLI with the OWNER connection (DDL needs it), never from a user request:
//   1. shape check (OverlayPackageSchema) and `requiresRuntime` against this runtime;
//   2. merge with the licensed base metadata — any error refuses the package (readable list);
//   3. one transaction: newer than the active package, schema sync (custom tables/columns,
//      archived columns, cf expression indexes; logged), the package row becomes `active`.
// A failure rolls everything back and leaves the previous package active.
import { AppError } from '@nexus/contracts';
import { type ModuleSet, OverlayPackageSchema, satisfiesRange } from '@nexus/core-metadata';
import {
  type Database,
  DdlError,
  type DdlStatement,
  metaPackages,
  syncMetadataSchema,
} from '@nexus/db';
import { and, desc, eq, sql } from 'drizzle-orm';

import { type LoadedMetadata, mergeEffective } from './metadata-store.js';
import { RUNTIME_VERSION } from './version.js';

export interface ApplyPackageInput {
  tenantId: string;
  /** The package JSON (overlay) as received. */
  overlay: unknown;
  installedBy: string;
  notes?: string;
  /** The signed package (JWS) it came from — kept so every load re-verifies it (05 §6). */
  signed?: string;
}

export interface ApplyPackageResult {
  version: number;
  hash: string;
  warnings: LoadedMetadata['warnings'];
  ddl: DdlStatement[];
}

const PACKAGE_LOCK_KEY = '5639413233818835273';

export async function applyPackage(
  deps: { ownerDb: Database; modules: ModuleSet; runtimeVersion?: string; now?: () => Date },
  input: ApplyPackageInput,
): Promise<ApplyPackageResult> {
  const parsed = OverlayPackageSchema.safeParse(input.overlay);
  if (!parsed.success) {
    throw new AppError('VALIDATION_FAILED', 'The package is malformed', {
      details: parsed.error.issues.slice(0, 100).map((i) => ({
        path: i.path.join('.'),
        code: i.code,
        message: i.message,
      })),
    });
  }
  const overlay = parsed.data;
  const runtime = deps.runtimeVersion ?? RUNTIME_VERSION;
  if (!satisfiesRange(runtime, overlay.requiresRuntime)) {
    throw new AppError(
      'INVALID_STATE',
      `The package needs runtime ${overlay.requiresRuntime}; this is ${runtime}`,
      { details: [{ path: 'requiresRuntime', code: 'runtime_mismatch', message: runtime }] },
    );
  }
  const merged = await mergeEffective(deps.modules, overlay);
  if (merged.errors.length) {
    throw new AppError('VALIDATION_FAILED', `The package has ${merged.errors.length} error(s)`, {
      details: merged.errors.slice(0, 200).map((e) => ({
        path: e.path,
        code: e.code,
        message: e.op === undefined ? e.message : `operation ${e.op}: ${e.message}`,
      })),
    });
  }

  return deps.ownerDb.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${PACKAGE_LOCK_KEY}::bigint)`);
    const [latest] = await tx
      .select({ version: metaPackages.version })
      .from(metaPackages)
      .where(eq(metaPackages.tenantId, input.tenantId))
      .orderBy(desc(metaPackages.version))
      .limit(1);
    if (latest && overlay.packageVersion <= latest.version) {
      throw new AppError(
        'INVALID_STATE',
        `Package version ${overlay.packageVersion} is not newer than ${latest.version}`,
        {
          details: [{ path: 'packageVersion', code: 'not_newer', message: String(latest.version) }],
        },
      );
    }
    let ddl: DdlStatement[];
    try {
      ddl = await syncMetadataSchema(tx, merged.metadata.entities, {
        packageVersion: overlay.packageVersion,
        ...(deps.now ? { now: deps.now() } : {}),
      });
    } catch (error) {
      if (error instanceof DdlError) {
        throw new AppError('VALIDATION_FAILED', error.message, {
          details: [{ path: error.target, code: 'ddl', message: error.message }],
        });
      }
      throw error;
    }
    await tx
      .update(metaPackages)
      .set({ status: 'superseded' })
      .where(and(eq(metaPackages.tenantId, input.tenantId), eq(metaPackages.status, 'active')));
    await tx.insert(metaPackages).values({
      tenantId: input.tenantId,
      version: overlay.packageVersion,
      hash: merged.hash,
      overlay,
      signed: input.signed ?? null,
      requiresRuntime: overlay.requiresRuntime,
      status: 'active',
      report: { warnings: merged.warnings, ddl: ddl.map((d) => `${d.action} ${d.target}`) },
      notes: input.notes ?? null,
      installedBy: input.installedBy,
    });
    return { version: overlay.packageVersion, hash: merged.hash, warnings: merged.warnings, ddl };
  });
}
