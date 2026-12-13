// Texts of the metadata form renderer (@nexus/ui `MetadataFormLabels`), in one place so the
// runtime app and the Studio preview show a form with exactly the same words (P3-09).
import type { Translate } from './translate.js';

export function formRendererLabels(t: Translate) {
  return {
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
  };
}
