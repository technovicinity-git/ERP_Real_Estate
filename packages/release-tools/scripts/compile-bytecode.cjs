// V8 bytecode for a release (docs/05 §2.1 step 3; P9-01), standalone so it runs inside the
// runtime image's own Node (bytecode only runs on the exact Node/V8 build that compiled it):
//   node compile-bytecode.cjs <release-dir>…
// Each entry in release.json becomes <entry>.jsc and its <entry>.js a two-line loader; bytenode
// comes from the release's own node_modules (it is one of its dependencies).
/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- a plain CommonJS script by design */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

async function compile(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'release.json'), 'utf8'));
  const bytenode = require(path.join(dir, 'node_modules', 'bytenode'));
  const done = [];
  for (const entry of manifest.entries) {
    const js = path.join(dir, `${entry}.js`);
    const jsc = path.join(dir, `${entry}.jsc`);
    if (!fs.existsSync(js)) throw new Error(`${js} is missing`);
    await bytenode.compileFile({ filename: js, output: jsc, compileAsModule: true });
    fs.writeFileSync(js, `'use strict';require('bytenode');require('./${entry}.jsc');\n`);
    done.push(`${entry}.jsc`);
  }
  return done;
}

(async () => {
  const dirs = process.argv.slice(2);
  if (!dirs.length) throw new Error('Usage: node compile-bytecode.cjs <release-dir>…');
  for (const dir of dirs) {
    const done = await compile(path.resolve(dir));
    process.stdout.write(`${path.basename(dir)}: ${done.join(', ')}\n`);
  }
})().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
