// What a file really is (docs/09 §5, P1-08): the declared type must match the first bytes
// ("magic bytes"). Only document and image types an ERP needs are accepted; executables and
// script carriers (HTML, SVG, JavaScript) never are — whatever the name or declared type says.
import { AppError } from '@nexus/contracts';

export const ALLOWED_TYPES = {
  'application/pdf': 'PDF',
  'image/png': 'PNG image',
  'image/jpeg': 'JPEG image',
  'image/gif': 'GIF image',
  'image/webp': 'WebP image',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel workbook',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint',
  'text/csv': 'CSV',
  'text/plain': 'Text',
} as const;
export type AllowedType = keyof typeof ALLOWED_TYPES;

/** How many leading bytes `sniff` needs. */
export const SNIFF_BYTES = 8192;

const startsWith = (head: Uint8Array, bytes: number[], offset = 0) =>
  bytes.every((b, i) => head[offset + i] === b);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function isText(head: Uint8Array): boolean {
  if (head.includes(0)) return false;
  try {
    // `stream: true`: a multi-byte character cut at the end of the head is fine.
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
  } catch {
    return false;
  }
  const start = new TextDecoder().decode(head.subarray(0, 512)).trimStart().toLowerCase();
  // Script carriers posing as text.
  return !/^(<!doctype|<html|<script|<svg|<\?xml|<body|<head|<iframe)/.test(start);
}

const MATCHERS: Record<AllowedType, (head: Uint8Array) => boolean> = {
  'application/pdf': (h) => startsWith(h, ascii('%PDF-')),
  'image/png': (h) => startsWith(h, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': (h) => startsWith(h, [0xff, 0xd8, 0xff]),
  'image/gif': (h) => startsWith(h, ascii('GIF87a')) || startsWith(h, ascii('GIF89a')),
  'image/webp': (h) => startsWith(h, ascii('RIFF')) && startsWith(h, ascii('WEBP'), 8),
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': isOfficeZip,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': isOfficeZip,
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': isOfficeZip,
  'text/csv': isText,
  'text/plain': isText,
};

/** A ZIP whose entries include `[Content_Types].xml` (every Office Open XML file has it first). */
function isOfficeZip(head: Uint8Array): boolean {
  if (!startsWith(head, [0x50, 0x4b, 0x03, 0x04])) return false;
  return Buffer.from(head).includes('[Content_Types].xml');
}

function refuse(message: string, code: string): AppError {
  return new AppError('VALIDATION_FAILED', message, {
    details: [{ path: 'file', code, message }],
  });
}

/** The normalised type: `image/JPEG; charset=x` → `image/jpeg`. */
export function normaliseType(declared: string | undefined): string {
  return (declared ?? '').split(';')[0]!.trim().toLowerCase();
}

/** Throws unless the type is allowed and the content really is that type. */
export function assertFileType(declared: string | undefined, head: Uint8Array): AllowedType {
  const type = normaliseType(declared);
  if (!(type in ALLOWED_TYPES)) {
    throw refuse(`Files of type "${type || 'unknown'}" can't be uploaded`, 'type_not_allowed');
  }
  if (head.byteLength === 0) throw refuse('The file is empty', 'empty');
  if (!MATCHERS[type as AllowedType](head)) {
    throw refuse(
      `The file's content isn't a ${ALLOWED_TYPES[type as AllowedType]}`,
      'type_mismatch',
    );
  }
  return type as AllowedType;
}

/**
 * A safe display name: no folders, no control characters, no leading dots, ≤ 200 characters.
 * Never used as a storage path (keys are generated).
 */
export function sanitiseFileName(name: string | undefined): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  const clean = base
    // eslint-disable-next-line no-control-regex -- control characters are exactly what goes
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 200);
  return clean || 'file';
}
