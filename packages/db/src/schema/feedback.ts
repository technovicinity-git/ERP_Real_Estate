// In-app feedback (P9-13, 14 §14): what a user sends from the account menu. It stays on the
// client's server — the client's admin can read every item (`core.feedback.read`) — and the
// agent forwards pending items to vendor support over its signed channel, then marks them sent.
import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

import { standardColumns, tenantIsolation } from '../columns.js';
import { tenants } from './core.js';

export const FEEDBACK_KINDS = ['problem', 'idea', 'question'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export const FEEDBACK_STATUSES = ['pending', 'sent'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export const FEEDBACK_SCREENSHOT_MIMES = ['image/png', 'image/jpeg'] as const;

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/** Raw bytes (a screenshot of at most 700 KiB — checked by the API and the table). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const feedback = pgTable(
  'feedback',
  {
    ...standardColumns(),
    kind: text('kind').$type<FeedbackKind>().notNull(),
    message: text('message').notNull(),
    /** The screen it was sent from (path only, no query string). */
    pagePath: text('page_path').notNull(),
    locale: text('locale').notNull(),
    /** The runtime release the user was on. */
    runtimeVersion: text('runtime_version').notNull(),
    screenshot: bytea('screenshot'),
    screenshotMime: text('screenshot_mime'),
    status: text('status').$type<FeedbackStatus>().notNull().default('pending'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Forwarding attempts that failed (the agent retries on its next run). */
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [
    foreignKey({
      name: 'feedback_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('feedback_tenant_id_idx').on(t.tenantId, t.createdAt),
    index('feedback_pending_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'pending' and ${t.deletedAt} is null`),
    check('feedback_kind_check', sql`${t.kind} in (${inList(FEEDBACK_KINDS)})`),
    check('feedback_status_check', sql`${t.status} in (${inList(FEEDBACK_STATUSES)})`),
    check('feedback_message_check', sql`char_length(${t.message}) between 3 and 4000`),
    check(
      'feedback_screenshot_check',
      sql`(${t.screenshot} is null and ${t.screenshotMime} is null) or (${t.screenshotMime} in (${inList(FEEDBACK_SCREENSHOT_MIMES)}) and octet_length(${t.screenshot}) <= 716800)`,
    ),
    tenantIsolation(),
  ],
).enableRLS();
