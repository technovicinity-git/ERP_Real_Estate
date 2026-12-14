#!/usr/bin/env node
// Bangla copy review (P9-12): a round trip through a spreadsheet for a native speaker.
//
//   pnpm --filter @nexus/i18n review:export [file.csv] [--since <git ref>]
//     key, English, Bangla now, an empty "Bangla (corrected)" column and a comment column.
//     UTF-8 with BOM so Excel and LibreOffice show Bangla. --since lists only the messages
//     added or changed after that commit (a release tag), for a review of what is new.
//     A second file, <name>-glossary.csv, lists the agreed terms (glossary.json).
//
//   pnpm --filter @nexus/i18n review:import <file.csv>
//     Applies every non-empty "Bangla (corrected)" cell to bn.json. Nothing is written when
//     any row is wrong: an unknown key, a {placeholder} missing or added, an empty text.
//     Then run the tests (`pnpm --filter @nexus/i18n test`): they check the glossary.
//
// In-house on purpose (no CSV dependency): the format is four columns we write ourselves.
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DICT = path.join(ROOT, 'src', 'dictionaries');
const HEADER = ['key', 'English', 'Bangla', 'Bangla (corrected)', 'Comment'];

const read = (file) => JSON.parse(readFileSync(path.join(DICT, file), 'utf8'));
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

export function toCsv(rows) {
  const cell = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  return `\uFEFF${rows.map((r) => r.map((v) => cell(String(v ?? ''))).join(',')).join('\r\n')}\r\n`;
}

/** RFC 4180: quoted cells may hold commas, quotes ("") and line breaks. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

/** Keys whose English or Bangla changed after `ref` (new keys included). */
function changedSince(ref, en, bn) {
  const at = (file) => {
    try {
      const rel = path.relative(execGitRoot(), path.join(DICT, file)).replaceAll('\\', '/');
      return JSON.parse(execFileSync('git', ['show', `${ref}:${rel}`], { encoding: 'utf8' }));
    } catch {
      throw new Error(`Cannot read ${file} at ${ref}: is it a commit or tag?`);
    }
  };
  const [oldEn, oldBn] = [at('en.json'), at('bn.json')];
  return Object.keys(en).filter((k) => oldEn[k] !== en[k] || oldBn[k] !== bn[k]);
}

function execGitRoot() {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: ROOT,
    encoding: 'utf8',
  }).trim();
}

export function applyReview(rows, en, bn) {
  const [head, ...body] = rows;
  const col = (name) => head.indexOf(name);
  const [k, fix] = [col('key'), col('Bangla (corrected)')];
  if (k < 0 || fix < 0)
    return { errors: ['The file has no "key" or "Bangla (corrected)" column.'] };
  const errors = [];
  const changes = [];
  body.forEach((r, i) => {
    const key = r[k]?.trim() ?? '';
    const text = r[fix]?.trim() ?? '';
    if (!text) return;
    const line = i + 2;
    if (!(key in en)) return void errors.push(`Row ${line}: unknown key "${key}".`);
    const want = placeholders(en[key]).join(', ');
    const got = placeholders(text).join(', ');
    if (want !== got)
      return void errors.push(
        `Row ${line} (${key}): placeholders {${got}} — English has {${want}}.`,
      );
    if (text !== bn[key]) changes.push([key, text]);
  });
  if (errors.length) return { errors };
  const next = { ...bn };
  for (const [key, text] of changes) next[key] = text;
  return { errors: [], changes, next };
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const en = read('en.json');
  const bn = read('bn.json');
  if (cmd === 'export') {
    const sinceAt = rest.indexOf('--since');
    const since = sinceAt >= 0 ? rest[sinceAt + 1] : null;
    const file = rest.find((a, i) => !a.startsWith('--') && i !== sinceAt + 1) ?? 'bn-review.csv';
    const keys = since ? changedSince(since, en, bn) : Object.keys(en);
    writeFileSync(file, toCsv([HEADER, ...keys.map((key) => [key, en[key], bn[key], '', ''])]));
    const glossary = JSON.parse(readFileSync(path.join(ROOT, 'glossary.json'), 'utf8'));
    const gFile = file.replace(/(\.csv)?$/i, '-glossary.csv');
    writeFileSync(
      gFile,
      toCsv([
        ['English (pattern)', 'Bangla', 'Not', 'Note'],
        ...glossary.terms.map((t) => [
          t.en.replaceAll('\\b', ''),
          t.bn.join(' / '),
          (t.avoid ?? []).join(' / '),
          t.note ?? '',
        ]),
      ]),
    );
    console.log(`${keys.length} messages → ${file}; glossary → ${gFile}`);
    return 0;
  }
  if (cmd === 'import' && rest[0]) {
    const result = applyReview(parseCsv(readFileSync(rest[0], 'utf8')), en, bn);
    if (result.errors.length) {
      console.error(`Nothing changed. Fix these rows first:\n${result.errors.join('\n')}`);
      return 1;
    }
    writeFileSync(path.join(DICT, 'bn.json'), `${JSON.stringify(result.next, null, 2)}\n`);
    console.log(`${result.changes.length} Bangla messages updated in bn.json.`);
    for (const [key, text] of result.changes) console.log(`  ${key}: ${bn[key]} → ${text}`);
    return 0;
  }
  console.error('Usage: review.mjs export [file.csv] [--since <ref>] | import <file.csv>');
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]))
  process.exitCode = main(process.argv.slice(2));
