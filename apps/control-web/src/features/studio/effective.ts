// Live validation in the designers (P3-09..P3-11): the console merges the draft over the licensed
// base with the SAME @nexus/core-metadata code as the control plane and the runtime, plus the
// Studio checks, so problems show while editing. The server validates again on save and publish.
import type { StudioContext, StudioIssue } from '@nexus/control-contracts';
import {
  type EffectiveMetadata,
  mergeMetadata,
  type MetadataBundle,
  OverlayPackageSchema,
  studioChecks,
  touchedObjects,
} from '@nexus/core-metadata';
import { useMemo } from 'react';

import type { Op } from './ops';

export interface LiveResult {
  metadata: EffectiveMetadata;
  issues: StudioIssue[];
}

export function liveCheck(
  ctx: Pick<StudioContext, 'base' | 'codeRefs' | 'requiresRuntime'>,
  operations: readonly Op[],
): LiveResult {
  const base = ctx.base as unknown as MetadataBundle;
  const shape = OverlayPackageSchema.safeParse({
    packageVersion: 1,
    requiresRuntime: ctx.requiresRuntime,
    operations,
  });
  if (!shape.success) {
    return {
      metadata: mergeMetadata(base, null).metadata,
      issues: shape.error.issues.slice(0, 200).map((i) => ({
        level: 'error' as const,
        ...(i.path[0] === 'operations' && typeof i.path[1] === 'number' ? { op: i.path[1] } : {}),
        path: i.path.join('.'),
        code: i.code,
        message: i.message,
      })),
    };
  }
  const merged = mergeMetadata(base, shape.data);
  const extra = merged.errors.length
    ? []
    : studioChecks(merged.metadata, {
        codeRefs: ctx.codeRefs,
        touched: touchedObjects(operations),
      });
  return {
    metadata: merged.metadata,
    issues: [...merged.errors, ...merged.warnings, ...extra].map((i) => ({
      level: i.level,
      ...(i.op !== undefined ? { op: i.op } : {}),
      path: i.path,
      code: i.code,
      message: i.message,
    })),
  };
}

export function useLive(
  ctx: Pick<StudioContext, 'base' | 'codeRefs' | 'requiresRuntime'>,
  operations: readonly Op[],
): LiveResult {
  return useMemo(() => liveCheck(ctx, operations), [ctx, operations]);
}

/** Issues about one object: its path prefix (`forms.unit.default`) or its operation. */
export function issuesFor(
  issues: readonly StudioIssue[],
  prefix: string,
  opIndex?: number,
): StudioIssue[] {
  return issues.filter(
    (i) =>
      i.path === prefix ||
      i.path.startsWith(`${prefix}.`) ||
      (opIndex !== undefined && opIndex >= 0 && i.op === opIndex),
  );
}
