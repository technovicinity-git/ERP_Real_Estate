'use client';
// Translated texts for the metadata renderers (@nexus/ui takes texts as props) and the
// mapping of API/rule error codes to messages (14 §7: every error says what to do).
import { isApiError } from '@nexus/api-client';
import type { ErrorDetail } from '@nexus/contracts';
import type { MessageKey, Translate } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import type { DataGridLabels, MetadataFormLabels } from '@nexus/ui';
import { useMemo } from 'react';

export function useFormLabels(): MetadataFormLabels {
  const { t } = useI18n();
  return useMemo(
    () => ({
      required: t('form.requiredMark'),
      yes: t('form.yes'),
      no: t('form.no'),
      selectPlaceholder: t('form.select'),
      searchPlaceholder: t('form.search'),
      searching: t('form.searching'),
      noResults: t('form.noResults'),
      clear: t('form.clear'),
      addRow: t('form.addRow'),
      removeRow: t('form.removeRow'),
      noRows: t('form.noRows'),
      computed: t('form.computed'),
      unsupported: t('form.unsupported'),
    }),
    [t],
  );
}

export function useGridLabels(): DataGridLabels {
  const { t } = useI18n();
  return useMemo(
    () => ({
      search: t('grid.search'),
      columns: t('grid.columns'),
      export: t('grid.export'),
      exportCsv: t('grid.exportCsv'),
      exportXlsx: t('grid.exportXlsx'),
      selectAll: t('grid.selectAll'),
      selectRow: (title) => t('grid.selectRow', { title }),
      selected: (count) => t('grid.selected', { count }),
      page: (page, pages) => t('grid.page', { page, pages }),
      previous: t('grid.previous'),
      next: t('grid.next'),
      rowsPerPage: t('grid.rowsPerPage'),
      total: (count) => t('grid.total', { count }),
      all: t('grid.all'),
      empty: t('grid.empty'),
      views: t('grid.views'),
      saveView: t('grid.saveView'),
      sum: t('grid.sum'),
      count: t('grid.count'),
      avg: t('grid.avg'),
    }),
    [t],
  );
}

const CODE_KEYS: Record<string, MessageKey> = {
  required: 'validation.required',
  invalid_format: 'validation.invalidFormat',
  invalid_type: 'validation.invalidType',
  invalid_option: 'validation.invalidOption',
  too_big: 'validation.tooBig',
  too_small: 'validation.tooSmall',
  too_precise: 'validation.tooPrecise',
  not_found: 'validation.notFound',
  read_only: 'validation.readOnly',
  unknown_field: 'validation.unknownField',
  custom: 'validation.custom',
  duplicate: 'validation.duplicate',
};

/** Field problems → `{ path: message }` in the user's language. */
export function detailsToErrors(
  details: readonly ErrorDetail[],
  t: Translate,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of details) {
    const key = CODE_KEYS[d.code];
    // Unknown codes keep the server's sentence (custom validation messages, etc.).
    out[d.path] ??= key ? t(key) : d.message;
  }
  return out;
}

/** Errors of a failed save, by field path; null when it wasn't a field-level problem. */
export function saveErrors(error: unknown, t: Translate): Record<string, string> | null {
  if (
    isApiError(error) &&
    (error.code === 'VALIDATION_FAILED' || error.code === 'DUPLICATE') &&
    error.details?.length
  ) {
    const details =
      error.code === 'DUPLICATE'
        ? error.details.map((d) => ({ ...d, code: 'duplicate' }))
        : error.details;
    return detailsToErrors(details, t);
  }
  return null;
}
