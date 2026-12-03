// Role export / import (docs/09 §2.6 #9, P1-04c): a role's permissions and field access as a
// file — JSON, or Excel for people who review access in a spreadsheet — to move it between
// companies or from staging. Import is two steps: preview (what would change, what is left
// out) and apply (through RbacAdminService, with every check of an edit).
import {
  AppError,
  type DroppedKey,
  type FieldChange,
  type GrantBrief,
  type ImportPreviewResponse,
  ROLE_EXPORT_FORMAT,
  type RoleDetail,
  type RoleExport,
  RoleExportSchema,
} from '@nexus/contracts';
import type { PermissionCatalog } from '@nexus/core-metadata';
import ExcelJS from 'exceljs';

import { brief, diffGrants } from '../rbac/admin-service.js';

/** Largest file accepted (also the raw body limit of the preview route). */
export const ROLE_FILE_LIMIT_BYTES = 1024 * 1024;
const MAX_ROWS = 5000;
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function roleToExport(role: RoleDetail, now: Date): RoleExport {
  return {
    format: ROLE_EXPORT_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    role: { key: role.key, name: role.name, description: role.description },
    grants: role.grants.map((g) => ({
      key: g.key,
      scope: g.scope,
      amountLimit: g.amountLimit ?? null,
      conditions: g.conditions ?? null,
      timeWindow: g.timeWindow ?? null,
    })),
    fieldAccess: role.fieldAccess,
  };
}

// ------------------------------------------------------------------ Excel

const json = (v: unknown) => (v == null ? '' : JSON.stringify(v));

/** Sheets: Role (key/value), Permissions, Fields — one row each, readable and editable. */
export async function roleToXlsx(file: RoleExport): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = 'Nexus ERP';
  const role = book.addWorksheet('Role');
  role.columns = [
    { header: 'property', key: 'property', width: 18 },
    { header: 'value', key: 'value', width: 48 },
  ];
  role.addRows([
    { property: 'format', value: file.format },
    { property: 'version', value: String(file.version) },
    { property: 'exportedAt', value: file.exportedAt },
    { property: 'key', value: file.role.key },
    { property: 'name_en', value: file.role.name.en },
    { property: 'name_bn', value: file.role.name.bn ?? '' },
    { property: 'description', value: file.role.description ?? '' },
  ]);
  const perms = book.addWorksheet('Permissions');
  perms.columns = [
    { header: 'key', key: 'key', width: 36 },
    { header: 'scope', key: 'scope', width: 10 },
    { header: 'amount_limit', key: 'amountLimit', width: 16 },
    { header: 'time_window', key: 'timeWindow', width: 40 },
    { header: 'conditions', key: 'conditions', width: 40 },
  ];
  perms.addRows(
    file.grants.map((g) => ({
      key: g.key,
      scope: g.scope,
      // Text, not a number: money stays exact (AGENTS rule 5).
      amountLimit: g.amountLimit ?? '',
      timeWindow: json(g.timeWindow),
      conditions: json(g.conditions),
    })),
  );
  perms.getColumn('amountLimit').numFmt = '@';
  const fields = book.addWorksheet('Fields');
  fields.columns = [
    { header: 'entity', key: 'entity', width: 20 },
    { header: 'field', key: 'field', width: 24 },
    { header: 'access', key: 'access', width: 10 },
  ];
  fields.addRows(file.fieldAccess);
  for (const sheet of [role, perms, fields]) sheet.getRow(1).font = { bold: true };
  return Buffer.from(await book.xlsx.writeBuffer());
}

function badFile(message: string): AppError {
  return new AppError('VALIDATION_FAILED', message, {
    details: [{ path: 'file', code: 'invalid_file', message }],
  });
}

/** Rows of a sheet as `header → text`, header row first; at most MAX_ROWS. */
function rowsOf(book: ExcelJS.Workbook, name: string): Record<string, string>[] {
  const sheet = book.getWorksheet(name);
  if (!sheet) throw badFile(`The sheet "${name}" is missing`);
  if (sheet.actualRowCount > MAX_ROWS + 1) throw badFile(`At most ${MAX_ROWS} rows per sheet`);
  const headers: string[] = [];
  sheet.getRow(1).eachCell((cell, col) => (headers[col] = cell.text.trim()));
  const out: Record<string, string>[] = [];
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const record: Record<string, string> = {};
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const header = headers[col];
      if (header) record[header] = cell.text.trim();
    });
    if (Object.values(record).some((v) => v !== '')) out.push(record);
  });
  return out;
}

function parseJsonCell(text: string | undefined, where: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw badFile(`${where} is not valid JSON`);
  }
}

/** Reads an exported workbook back into the JSON shape (validated by the caller). */
export async function roleFromXlsx(data: Buffer): Promise<unknown> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw badFile('The file is not an Excel workbook (.xlsx)');
  }
  const props: Record<string, string | undefined> = Object.fromEntries(
    rowsOf(book, 'Role').map((r): [string, string] => [r.property ?? '', r.value ?? '']),
  );
  return {
    format: props.format,
    version: Number(props.version),
    exportedAt: props.exportedAt,
    role: {
      key: props.key,
      name: { en: props.name_en, ...(props.name_bn ? { bn: props.name_bn } : {}) },
      description: props.description || null,
    },
    grants: rowsOf(book, 'Permissions').map((r, i) => ({
      key: r.key,
      scope: r.scope,
      amountLimit: r.amount_limit || null,
      timeWindow: parseJsonCell(r.time_window, `Permissions row ${i + 2}: time_window`),
      conditions: parseJsonCell(r.conditions, `Permissions row ${i + 2}: conditions`),
    })),
    fieldAccess: rowsOf(book, 'Fields').map((r) => ({
      entity: r.entity,
      field: r.field,
      access: r.access,
    })),
  };
}

/** Checks that a parsed upload (JSON body, or a workbook read back) is a role file. */
export function validateRoleFile(raw: unknown): RoleExport {
  const parsed = RoleExportSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw badFile(
      `This isn’t a role file from Nexus ERP (${issue?.path.join('.') || 'file'}: ${issue?.message ?? 'invalid'})`,
    );
  }
  return parsed.data;
}

/** Reads an uploaded workbook, with the size limit. */
export async function readXlsxUpload(data: unknown): Promise<unknown> {
  if (!Buffer.isBuffer(data) || data.length === 0) throw badFile('The file is empty');
  if (data.length > ROLE_FILE_LIMIT_BYTES) throw badFile('The file is larger than 1 MB');
  return roleFromXlsx(data);
}

// ---------------------------------------------------------------- preview

/**
 * What importing `file` would do: keys this ERP doesn't have (a deselected feature) or that
 * only the vendor may grant are left out; the rest is compared with the role of the same key.
 */
export function previewImport(
  file: RoleExport,
  catalog: PermissionCatalog,
  existing: RoleDetail | null,
): ImportPreviewResponse {
  const dropped: DroppedKey[] = [];
  const grants = file.grants.filter((g) => {
    const entry = catalog.get(g.key);
    if (!entry) {
      dropped.push({ key: g.key, reason: 'unknown', message: 'Not available in this ERP' });
      return false;
    }
    if (entry.vendorLocked) {
      dropped.push({ key: g.key, reason: 'vendor_locked', message: 'Reserved for the vendor' });
      return false;
    }
    return true;
  });
  const kept: RoleExport = { ...file, grants };
  const before = new Map<string, GrantBrief>(
    (existing?.grants ?? []).map((g) => [g.key, brief(g)]),
  );
  const after = new Map(grants.map((g) => [g.key, brief(g)]));
  const rule = (r: { entity: string; field: string }) => `${r.entity}\u0000${r.field}`;
  const oldRules = new Map((existing?.fieldAccess ?? []).map((r) => [rule(r), r]));
  const newRules = new Map(file.fieldAccess.map((r) => [rule(r), r]));
  const fieldChanges: FieldChange[] = [];
  for (const k of [...new Set([...oldRules.keys(), ...newRules.keys()])].sort()) {
    const b = oldRules.get(k);
    const a = newRules.get(k);
    if (b?.access === a?.access) continue;
    const { entity, field } = (a ?? b)!;
    fieldChanges.push({ entity, field, before: b?.access ?? null, after: a?.access ?? null });
  }
  return {
    file: kept,
    existing: existing
      ? { id: existing.id, key: existing.key, name: existing.name, isSystem: existing.isSystem }
      : null,
    changes: diffGrants(before, after),
    fieldChanges,
    dropped,
  };
}
