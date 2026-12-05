'use client';
import { ErrorContent, type ErrorPageProps } from '../features/states/ErrorContent';

export default function ErrorPage(props: ErrorPageProps) {
  return (
    <main id="main" className="p-4 sm:p-6">
      <ErrorContent {...props} />
    </main>
  );
}
