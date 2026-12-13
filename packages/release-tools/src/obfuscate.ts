// Obfuscation profiles (docs/05 §2.1 step 2; P9-01). `high` for the licence checks, the metadata
// merger and the package verifier: control-flow flattening, dead code, encoded string arrays.
// `medium` for the rest of our code (performance matters): renamed identifiers and an encoded
// string array, no flattening. Module scope only — exports and imports keep their names so the
// bundler can still link the files.
import JavaScriptObfuscator, { type ObfuscatorOptions } from 'javascript-obfuscator';

export type Profile = 'high' | 'medium';

const COMMON: ObfuscatorOptions = {
  compact: true,
  sourceMap: false,
  target: 'node',
  // ES modules before bundling: their exports and imports must keep their names.
  renameGlobals: false,
  identifierNamesGenerator: 'hexadecimal',
  stringArray: true,
  stringArrayCallsTransform: true,
  stringArrayIndexShift: true,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  splitStrings: false,
  // Log messages and errors stay readable for support; the code around them doesn't.
  disableConsoleOutput: false,
  selfDefending: false,
  debugProtection: false,
  unicodeEscapeSequence: false,
  numbersToExpressions: false,
  simplify: true,
  transformObjectKeys: false,
};

export const PROFILES: Record<Profile, ObfuscatorOptions> = {
  high: {
    ...COMMON,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.75,
    deadCodeInjection: true,
    deadCodeInjectionThreshold: 0.3,
    stringArrayEncoding: ['rc4'],
    stringArrayThreshold: 1,
    stringArrayWrappersCount: 2,
    stringArrayWrappersType: 'function',
    numbersToExpressions: true,
    splitStrings: true,
    splitStringsChunkLength: 8,
  },
  medium: {
    ...COMMON,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    stringArrayEncoding: ['base64'],
    stringArrayThreshold: 0.75,
    stringArrayWrappersCount: 1,
  },
};

/** Obfuscates one ES module's code with a profile; `name` only labels errors. */
export function obfuscate(code: string, profile: Profile, name: string): string {
  try {
    return JavaScriptObfuscator.obfuscate(code, {
      ...PROFILES[profile],
      sourceType: 'module',
    }).getObfuscatedCode();
  } catch (e) {
    throw new Error(`Obfuscating ${name} failed: ${e instanceof Error ? e.message : String(e)}`, {
      cause: e,
    });
  }
}
