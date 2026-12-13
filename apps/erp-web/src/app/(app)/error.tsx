'use client';
// Route error inside the shell (the shell's <main> holds it). A FORBIDDEN API error shows
// the access-denied state instead of "Something went wrong" (14 §6).
import { isApiError } from '@nexus/api-client';

import { AccessDeniedContent } from '../../features/states/AccessDeniedContent';
import { ErrorContent, type ErrorPageProps } from '../../features/states/ErrorContent';

export default function ErrorPage(props: ErrorPageProps) {
  if (isApiError(props.error) && props.error.code === 'FORBIDDEN') {
    return <AccessDeniedContent reference={props.error.requestId} />;
  }
  return <ErrorContent {...props} />;
}
