// Update a record (07 §4.3 `PATCH /e/:entity/:id` with `version` — optimistic lock, 07 §1).
// On success the record cache gets the server's answer and lists refresh. A
// VERSION_CONFLICT (409) reaches the caller as an ApiError so the screen can show the
// "someone else changed this record" dialog (14 §4.3).
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { entityPath } from './list-query.js';

export interface UpdateRecordInput {
  id: string;
  /** The version the user edited; the server rejects stale versions with 409. */
  version: number;
  changes: Record<string, unknown>;
}

export function useUpdateRecord<T extends z.ZodType>(entity: string, schema: T) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version, changes }: UpdateRecordInput) =>
      http.patch(entityPath(entity, id), { body: { ...changes, version }, schema }),
    onSuccess: async (record, { id }) => {
      queryClient.setQueryData(entityKeys.record(entity, id), record);
      await queryClient.invalidateQueries({ queryKey: entityKeys.lists(entity) });
    },
  });
}
