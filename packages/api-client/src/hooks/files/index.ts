// Files and attachments (07 §4, P1-08). Uploads send the raw file; downloads ask for a short-lived
// signed link first (the link is what goes into <a href> / <img src>).
import {
  AttachmentSchema,
  AttachmentsResponseSchema,
  type AttachRequest,
  type Disposition,
  FileLinkResponseSchema,
  FileResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';

export const fileKeys = {
  all: ['files'] as const,
  attachments: (entity: string, recordId: string) =>
    [...fileKeys.all, 'attachments', entity, recordId] as const,
};

/** Upload and validation errors are shown by the screen (size, type, virus). */
const SCREEN_HANDLES = { silent: true } as const;

export function useUploadFile() {
  const http = useHttp();
  return useMutation({
    mutationFn: (file: File) =>
      http.post('/files', {
        query: { name: file.name },
        file,
        schema: FileResponseSchema,
      }),
    meta: SCREEN_HANDLES,
  });
}

export function useAttachments(entity: string, recordId: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: fileKeys.attachments(entity, recordId),
    queryFn: ({ signal }) =>
      http.get(`/e/${entity}/${encodeURIComponent(recordId)}/attachments`, {
        schema: AttachmentsResponseSchema,
        signal,
      }),
    enabled,
  });
}

export function useAttach(entity: string, recordId: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AttachRequest) =>
      http.post(`/e/${entity}/${encodeURIComponent(recordId)}/attachments`, {
        body,
        schema: AttachmentSchema,
      }),
    meta: SCREEN_HANDLES,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: fileKeys.attachments(entity, recordId) }),
  });
}

export function useDetach(entity: string, recordId: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      http.delete(`/e/${entity}/${encodeURIComponent(recordId)}/attachments/${id}`, {
        query: { version },
      }),
    meta: SCREEN_HANDLES,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: fileKeys.attachments(entity, recordId) }),
  });
}

/** A signed link (valid 5 minutes) — request it when the user clicks, not ahead of time. */
export function useFileLink() {
  const http = useHttp();
  return useMutation({
    mutationFn: ({
      fileId,
      disposition = 'attachment',
    }: {
      fileId: string;
      disposition?: Disposition;
    }) =>
      http.post(`/files/${fileId}/link`, { body: { disposition }, schema: FileLinkResponseSchema }),
  });
}
