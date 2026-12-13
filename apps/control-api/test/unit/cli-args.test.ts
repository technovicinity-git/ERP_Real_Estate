// CLI options: `pnpm <script> -- --flag value` passes the `--` through; it must not break parsing.
import { describe, expect, it } from 'vitest';

import { cliOptions } from '../../src/cli/args.js';

describe('cliOptions', () => {
  it('accepts flags with or without the pnpm `--` separator', () => {
    expect(cliOptions(['purpose', 'dir'], ['--', '--purpose', 'license'])).toEqual({
      purpose: 'license',
    });
    expect(cliOptions(['purpose', 'dir'], ['--purpose', 'license', '--dir', 'x'])).toEqual({
      purpose: 'license',
      dir: 'x',
    });
    expect(
      cliOptions(['name', 'email'], ['--', '--name', 'Jane Doe', '--email', 'jane@vendor.test']),
    ).toEqual({ name: 'Jane Doe', email: 'jane@vendor.test' });
  });

  it('still refuses unknown flags', () => {
    expect(() => cliOptions(['purpose'], ['--porpose', 'license'])).toThrow();
  });
});
