// Server-side: the client's brand (14 §2). From the fixture until tenant settings exist
// (P1-01); the colour is turned into AA-safe tokens and inlined by the root layout, so the
// first paint is already branded (no flash).
import { brandCss, brandTokens } from '@nexus/ui';

import { SHELL_FIXTURE, type ShellBranding } from '../features/shell/fixtures';

export function getBranding(): ShellBranding {
  return SHELL_FIXTURE.branding;
}

/** CSS overriding --primary/--accent/--ring, or null for the default Nexus look. */
export function getBrandCss(): string | null {
  const color = getBranding().primaryColor;
  const tokens = color ? brandTokens(color) : null;
  return tokens ? brandCss(tokens) : null;
}
