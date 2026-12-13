// All server data is company-scoped (docs/11 §3.3 rule 8): when the tab's company changes,
// everything cached for the old company must go. Generic on purpose — the app passes the
// clean-up (QueryClient, grid selection); this package never touches server data.
import type { SessionStore } from './session.store.js';

export type CompanyChangeHandler = (next: string | null, previous: string | null) => void;

/**
 * Calls `onChange` whenever the company actually changes (not for the current value, not
 * for a same-company set). Returns the unsubscribe function — use it as an effect clean-up.
 */
export function bindCompanyScope(
  session: SessionStore,
  onChange: CompanyChangeHandler,
): () => void {
  return session.subscribe((state, previous) => {
    if (state.companyId !== previous.companyId) onChange(state.companyId, previous.companyId);
  });
}
