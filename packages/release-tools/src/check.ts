// The release check (P9-01 AC: "the image contains no .ts / readable source of licensing"):
// no TypeScript, no source maps or source-map comments, entries shipped as bytecode (when
// required), and none of the licensing package's own identifiers readable in any shipped file.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface CheckIssue {
  file: string;
  problem: string;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/**
 * The licensing package's own function and class names (8+ characters) — what would make its
 * logic readable if they survived into the release. Names also used as property names (fields of
 * the licence or the heartbeat, which must keep their names on the wire) are left out.
 */
export function licensingSentinels(licensingDist: string): string[] {
  const declared = new Set<string>();
  const properties = new Set<string>();
  for (const file of walk(licensingDist).filter((f) => f.endsWith('.js'))) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\b(?:function\*?|class)\s+([A-Za-z_$][\w$]{7,})/g))
      declared.add(m[1]!);
    for (const m of src.matchAll(/(?:\.|\b)([A-Za-z_$][\w$]{7,})\s*:/g)) properties.add(m[1]!);
    for (const m of src.matchAll(/\.([A-Za-z_$][\w$]{7,})\b/g)) properties.add(m[1]!);
  }
  return [...declared].filter((n) => !properties.has(n)).sort();
}

export function checkRelease(
  dir: string,
  options: { sentinels: readonly string[]; requireBytecode: boolean; requireIntegrity?: boolean },
): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const files = walk(dir);
  const rel = (f: string) => path.relative(dir, f).split(path.sep).join('/');
  const manifest = JSON.parse(readFileSync(path.join(dir, 'release.json'), 'utf8')) as {
    entries: string[];
  };
  for (const f of files) {
    const r = rel(f);
    // Third-party runtime packages (bytenode, fonts) are not ours to check.
    if (r.startsWith('node_modules/')) continue;
    if (/\.(ts|tsx|mts|cts)$/.test(r) && !r.endsWith('.d.ts'))
      issues.push({ file: r, problem: 'TypeScript source shipped' });
    if (r.endsWith('.d.ts')) issues.push({ file: r, problem: 'type declarations shipped' });
    if (r.endsWith('.map')) issues.push({ file: r, problem: 'source map shipped' });
    if (!/\.(js|cjs|jsc)$/.test(r)) continue;
    const text = readFileSync(f, 'latin1');
    if (text.includes('sourceMappingURL=')) issues.push({ file: r, problem: 'source map comment' });
    const readable = options.sentinels.filter((s) => text.includes(s));
    if (readable.length)
      issues.push({
        file: r,
        problem: `licensing identifiers readable: ${readable.slice(0, 5).join(', ')}${readable.length > 5 ? '…' : ''}`,
      });
  }
  // The file manifest the runtime checks itself against (05 §6, P9-02).
  if (
    options.requireIntegrity &&
    !files.some((f) => ['integrity.jws', 'integrity.json'].includes(rel(f)))
  )
    issues.push({ file: 'integrity.jws', problem: 'no integrity manifest' });
  if (options.requireBytecode)
    for (const entry of manifest.entries) {
      if (!files.some((f) => rel(f) === `${entry}.jsc`))
        issues.push({ file: `${entry}.jsc`, problem: 'entry not compiled to bytecode' });
      const loader = files.find((f) => rel(f) === `${entry}.js`);
      if (loader && statSync(loader).size > 200)
        issues.push({ file: `${entry}.js`, problem: 'entry still ships JavaScript source' });
    }
  return issues;
}
