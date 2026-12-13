// PDF document information (docs/05 §7, P9-03): every PDF the runtime prints carries the
// instance's build watermark in its Info dictionary (Creator/Producer/Keywords + /NexusBuild).
// Written as an incremental update (ISO 32000-1 §7.5.6): a new Info object, a one-entry xref
// section and a trailer with /Prev are appended; the original bytes stay untouched. PDFs that use
// cross-reference streams (no `trailer` keyword) are returned unchanged — Chromium writes a
// classic xref table.

export interface PdfInfo {
  creator?: string;
  producer?: string;
  keywords?: string;
  /** Extra Info keys (names without the slash, `[A-Za-z0-9]+`). */
  custom?: Record<string, string>;
}

/** Entries copied from the previous Info dictionary (the others are replaced). */
const KEPT = ['Title', 'Author', 'Subject', 'CreationDate', 'ModDate'] as const;

const latin1 = (b: Buffer) => b.toString('latin1');

/** A PDF text string: literal when plain ASCII, else UTF-16BE hex with a BOM. */
export function pdfString(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return `(${text.replace(/[\\()]/g, (c) => `\\${c}`)})`;
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0');
  return `<${hex.toUpperCase()}>`;
}

/** Reads one string or name token starting at `i` (after whitespace); returns the raw text. */
function readValue(s: string, i: number): string | null {
  while (i < s.length && /\s/.test(s[i]!)) i++;
  const c = s[i];
  if (c === '(') {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      const ch = s[j];
      if (ch === '\\') j++;
      else if (ch === '(') depth++;
      else if (ch === ')' && --depth === 0) return s.slice(i, j + 1);
    }
    return null;
  }
  if (c === '<' && s[i + 1] !== '<') {
    const end = s.indexOf('>', i);
    return end < 0 ? null : s.slice(i, end + 1);
  }
  return null;
}

function decodeString(raw: string): string {
  if (raw.startsWith('<')) {
    const hex = raw.slice(1, -1).replace(/\s/g, '');
    if (/^feff/i.test(hex)) {
      let out = '';
      for (let i = 4; i + 4 <= hex.length; i += 4)
        out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
      return out;
    }
    return Buffer.from(hex, 'hex').toString('latin1');
  }
  return raw
    .slice(1, -1)
    .replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_m, e: string) =>
      /^[0-7]/.test(e)
        ? String.fromCharCode(parseInt(e, 8))
        : (({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' } as Record<string, string>)[e] ?? e),
    );
}

interface Trailer {
  size: number;
  root: string;
  info: { num: number; gen: number } | null;
  id: string | null;
  startxref: number;
}

function lastTrailer(text: string): Trailer | null {
  const sx = text.lastIndexOf('startxref');
  const tr = text.lastIndexOf('trailer', sx);
  if (sx < 0 || tr < 0) return null;
  const dict = text.slice(tr, sx);
  const size = /\/Size\s+(\d+)/.exec(dict);
  const root = /\/Root\s+(\d+\s+\d+\s+R)/.exec(dict);
  const startxref = /startxref\s+(\d+)/.exec(text.slice(sx));
  if (!size || !root || !startxref) return null;
  const info = /\/Info\s+(\d+)\s+(\d+)\s+R/.exec(dict);
  const id = /\/ID\s*(\[[^\]]*\])/.exec(dict);
  return {
    size: Number(size[1]),
    root: root[1]!,
    info: info ? { num: Number(info[1]), gen: Number(info[2]) } : null,
    id: id ? id[1]! : null,
    startxref: Number(startxref[1]),
  };
}

/** The raw dictionary text of object `num gen` (its last definition). */
function objectText(text: string, num: number, gen: number): string | null {
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- object and generation numbers are integers
  const re = new RegExp(`(?:^|[\\r\\n\\s])${num}\\s+${gen}\\s+obj\\b`, 'g');
  let start = -1;
  for (let m = re.exec(text); m; m = re.exec(text)) start = m.index;
  if (start < 0) return null;
  const end = text.indexOf('endobj', start);
  return end < 0 ? null : text.slice(start, end);
}

/** Raw entries of an Info dictionary (string values only). */
function rawEntries(dict: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /\/([A-Za-z0-9]+)/g;
  for (let m = re.exec(dict); m; m = re.exec(dict)) {
    const value = readValue(dict, m.index + m[0].length);
    if (value !== null) {
      out.set(m[1]!, value);
      re.lastIndex = m.index + m[0].length + value.length;
    }
  }
  return out;
}

/** The document's current Info dictionary, decoded (`{}` when there is none). */
export function readPdfInfo(pdf: Buffer): Record<string, string> {
  const text = latin1(pdf);
  const trailer = lastTrailer(text);
  if (!trailer?.info) return {};
  const dict = objectText(text, trailer.info.num, trailer.info.gen);
  if (!dict) return {};
  return Object.fromEntries([...rawEntries(dict)].map(([k, v]) => [k, decodeString(v)]));
}

/** Appends an incremental update that replaces the Info dictionary (see the file comment). */
export function stampPdfInfo(pdf: Buffer, info: PdfInfo): Buffer {
  const text = latin1(pdf);
  const trailer = lastTrailer(text);
  if (!trailer) return pdf;
  const previous = trailer.info ? objectText(text, trailer.info.num, trailer.info.gen) : null;
  const entries = new Map<string, string>();
  if (previous) {
    const raw = rawEntries(previous);
    for (const key of KEPT) {
      const v = raw.get(key);
      if (v !== undefined) entries.set(key, v);
    }
  }
  if (info.creator !== undefined) entries.set('Creator', pdfString(info.creator));
  if (info.producer !== undefined) entries.set('Producer', pdfString(info.producer));
  if (info.keywords !== undefined) entries.set('Keywords', pdfString(info.keywords));
  for (const [k, v] of Object.entries(info.custom ?? {})) {
    if (!/^[A-Za-z0-9]+$/.test(k)) throw new Error(`Invalid PDF Info key "${k}"`);
    entries.set(k, pdfString(v));
  }

  const num = trailer.size;
  const body = [...entries].map(([k, v]) => `/${k} ${v}`).join('\n');
  const lead = pdf.at(-1) === 0x0a ? '' : '\n';
  const objOffset = pdf.length + lead.length;
  const obj = `${num} 0 obj\n<<\n${body}\n>>\nendobj\n`;
  const xrefOffset = objOffset + Buffer.byteLength(obj, 'latin1');
  const id = trailer.id ? ` /ID ${trailer.id}` : '';
  const tail =
    `xref\n${num} 1\n${String(objOffset).padStart(10, '0')} 00000 n \n` +
    `trailer\n<< /Size ${num + 1} /Root ${trailer.root} /Info ${num} 0 R${id} /Prev ${trailer.startxref} >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from(lead + obj + tail, 'latin1')]);
}
