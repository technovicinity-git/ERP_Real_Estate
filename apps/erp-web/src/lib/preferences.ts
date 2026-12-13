// Server-side: this device's display preferences (density, sidebar) from the `nexus_prefs`
// cookie, so the first paint already matches (docs/11 §3.4, 14 §2.3).
import {
  parsePreferences,
  type Preferences,
  PREFERENCES_COOKIE,
} from '@nexus/stores/preferences-cookie';
import { cookies } from 'next/headers';

export async function getRequestPreferences(): Promise<Preferences> {
  return parsePreferences((await cookies()).get(PREFERENCES_COOKIE)?.value);
}
