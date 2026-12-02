// Create a record (07 §4.3 `POST /e/:entity`); refreshes that entity's lists.
// `idempotent: true` (money-posting, 11 §3.3 rule 6) sends an Idempotency-Key that stays the
// same for repeated/failed submits of the same action and changes only after success — so a
// double-click or a retry after a lost response is applied once by the server.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import type { z } from 'zod';

import { newIdempotencyKey } from '../../idempotency.js';
import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { entityPath } from './list-query.js';

export interface CreateRecordOptions {
  idempotent?: boolean;
}

export function useCreateRecord<T extends z.ZodType>(
  entity: string,
  schema: T,
  options: CreateRecordOptions = {},
) {
  const http = useHttp();
  const queryClient = useQueryClient();
  const pendingKey = useRef<string | null>(null);

  return useMutation({
    mutationFn: (values: Record<string, unknown>) => {
      let idempotencyKey: string | undefined;
      if (options.idempotent) {
        pendingKey.current ??= newIdempotencyKey();
        idempotencyKey = pendingKey.current;
      }
      return http.post(entityPath(entity), {
        body: values,
        schema,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      });
    },
    onSuccess: async () => {
      pendingKey.current = null; // next submit is a new action
      await queryClient.invalidateQueries({ queryKey: entityKeys.lists(entity) });
    },
  });
}
