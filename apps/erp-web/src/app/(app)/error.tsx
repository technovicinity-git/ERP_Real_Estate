'use client';
// Route error inside the shell (the shell's <main> holds it).
import { ErrorContent, type ErrorPageProps } from '../../features/states/ErrorContent';

export default function ErrorPage(props: ErrorPageProps) {
  return <ErrorContent {...props} />;
}
