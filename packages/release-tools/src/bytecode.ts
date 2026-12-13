// V8 bytecode (docs/05 §2.1 step 3; P9-01): runs the standalone `scripts/compile-bytecode.cjs`,
// the same script the image builds run on the runtime image's own Node.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/compile-bytecode.cjs', import.meta.url));

/** Compiles a release's entries to bytecode (its node_modules must hold bytenode). */
export function compileRelease(dir: string): string {
  return execFileSync(process.execPath, [SCRIPT, path.resolve(dir)], { encoding: 'utf8' });
}
