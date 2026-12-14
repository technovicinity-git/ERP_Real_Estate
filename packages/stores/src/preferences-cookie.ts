// Server-safe part of the preferences store (no React, no 'use client'): the cookie format,
// so the root layout can render <html data-density> and the sidebar state on first paint.
import { z } from 'zod';

/** Readable cookie holding the user's display preferences on this device (docs/11 §3.4). */
export const PREFERENCES_COOKIE = 'nexus_prefs';

export const DENSITIES = ['comfortable', 'compact'] as const;
export type Density = (typeof DENSITIES)[number];

/** Unknown or missing values fall back to the defaults, so a bad cookie never breaks a page. */
export const PreferencesSchema = z.object({
  density: z.enum(DENSITIES).catch('comfortable'),
  sidebarCollapsed: z.boolean().catch(false),
  /** The release whose "What's new" this device has seen (P9-13); null = never shown here. */
  seenVersion: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .nullable()
    .catch(null),
});
export type Preferences = z.infer<typeof PreferencesSchema>;

export const DEFAULT_PREFERENCES: Readonly<Preferences> = Object.freeze({
  density: 'comfortable',
  sidebarCollapsed: false,
  seenVersion: null,
});

/**
 * Cookie value → preferences. The format is `density=compact&sidebar=1` (only cookie-safe
 * characters, so it reads the same whether or not the framework URL-decodes it).
 */
export function parsePreferences(value: string | null | undefined): Preferences {
  if (!value) return { ...DEFAULT_PREFERENCES };
  const params = new URLSearchParams(value);
  const sidebar = params.get('sidebar');
  return PreferencesSchema.parse({
    density: params.get('density') ?? undefined,
    sidebarCollapsed: sidebar === '1' ? true : sidebar === '0' ? false : undefined,
    seenVersion: params.get('seen') ?? null,
  });
}

export function serializePreferences(preferences: Preferences): string {
  const seen = preferences.seenVersion ? `&seen=${preferences.seenVersion}` : '';
  return `density=${preferences.density}&sidebar=${preferences.sidebarCollapsed ? '1' : '0'}${seen}`;
}
