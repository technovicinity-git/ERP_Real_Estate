// Projects as data-assignment targets (docs/09 §2.5): the admin screen assigns users to projects
// and the `project` row scope uses those assignments. Core can't read re_projects, so the module
// hands erp-api this provider when real_estate is loaded. Closed projects aren't offered.
import type { AssignmentTarget } from '@nexus/contracts';
import type { Transaction } from '@nexus/db';
import { and, asc, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import { reProjects } from './schema.js';

/** Structural copy of erp-api's AssignmentTargetProvider (modules never import the app). */
export interface ProjectAssignmentTargets {
  kind: 'project';
  search(tx: Transaction, q: string | undefined): Promise<AssignmentTarget[]>;
  resolve(tx: Transaction, ids: string[]): Promise<AssignmentTarget[]>;
}

const columns = { id: reProjects.id, code: reProjects.code, name: reProjects.name };

export const projectAssignmentTargets: ProjectAssignmentTargets = {
  kind: 'project',
  async search(tx, q) {
    const term = q?.trim();
    // Search text is literal: escape LIKE's wildcards and its escape character.
    const like = term ? `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    return tx
      .select(columns)
      .from(reProjects)
      .where(
        and(
          isNull(reProjects.deletedAt),
          ne(reProjects.status, 'closed'),
          like
            ? or(sql`${reProjects.code} ilike ${like}`, sql`${reProjects.name} ilike ${like}`)
            : undefined,
        ),
      )
      .orderBy(asc(reProjects.code))
      .limit(50);
  },
  async resolve(tx, ids) {
    if (ids.length === 0) return [];
    return tx
      .select(columns)
      .from(reProjects)
      .where(and(inArray(reProjects.id, ids), isNull(reProjects.deletedAt)));
  },
};
