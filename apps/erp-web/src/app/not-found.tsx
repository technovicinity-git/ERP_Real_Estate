// 404 for any URL without a page. It renders inside the app shell so the user keeps their
// navigation, and — unlike a catch-all page calling notFound() under a loading boundary —
// the response status stays a real 404. (app)/not-found.tsx handles notFound() from pages.
import { ErpShell } from '../features/shell/ErpShell';
import { NotFoundContent } from '../features/states/NotFoundContent';

export default function NotFound() {
  return (
    <ErpShell>
      <NotFoundContent />
    </ErpShell>
  );
}
