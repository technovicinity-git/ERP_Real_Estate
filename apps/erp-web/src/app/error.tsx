'use client';
// Route error outside the app shell (incl. a failing shell); inside it, (app)/error.tsx.
import { ErrorContent, type ErrorPageProps } from '../features/states/ErrorContent';

export default function ErrorPage(props: ErrorPageProps) {
  return (
    <main id="main" tabIndex={-1} className="p-4 outline-none sm:p-6">
      <ErrorContent {...props} />
    </main>
  );
}
