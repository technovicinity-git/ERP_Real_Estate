// Who holds a permission in a company (P5-17): the users a notice goes to — e.g. "a booking is
// waiting for your approval" to the holders of `re.booking.approve`. Explicit grants of an active
// role to an active user, in that company or in every company. Super-admin roles are left out on
// purpose (they hold everything; a notice to them about every approval would be noise), and so
// are grant conditions, amount limits and data scopes: the notice only points to the record,
// which the API still guards when it is opened.
import { sql } from 'drizzle-orm';

import type { Transaction } from './tenant.js';

export async function permissionHolders(
  tx: Transaction,
  input: { permission: string; companyId: string | null; except?: (string | null)[] },
): Promise<string[]> {
  const { rows } = await tx.execute<{ user_id: string }>(
    sql`select distinct ur.user_id
          from user_roles ur
          join roles r on r.id = ur.role_id and r.active and r.deleted_at is null
          join role_permissions rp on rp.role_id = r.id and rp.permission_key = ${input.permission}
          join users u on u.id = ur.user_id and u.status = 'active' and u.deleted_at is null
         where (ur.company_id is null or ur.company_id = ${input.companyId}::uuid)
         order by ur.user_id
         limit 50`,
  );
  const except = new Set((input.except ?? []).filter((x): x is string => !!x));
  return rows.map((r) => r.user_id).filter((id) => !except.has(id));
}
