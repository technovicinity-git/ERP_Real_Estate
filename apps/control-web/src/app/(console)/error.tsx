'use client';
import { ErrorContent, type ErrorPageProps } from '../../features/states/ErrorContent';

export default function ErrorPage(props: ErrorPageProps) {
  return <ErrorContent {...props} />;
}
