// Shared props of the metadata renderers (P2-09/P2-10). @nexus/ui never calls the API: the app
// passes metadata, values, lookup search and every visible text in.
import type { RuleContext } from '@nexus/core-metadata';
import type { Locale } from '@nexus/i18n';
import type { ComponentType } from 'react';

export type FieldLevel = 'read' | 'mask' | 'edit';

export interface LookupOption {
  id: string;
  title: string;
  subtitle?: string | null;
}

/** Async search for lookup fields: `entity` is the lookup's target entity key. */
export type LookupSearch = (entity: string, query: string) => Promise<LookupOption[]>;

/** Visible texts of the form renderer (translated by the app). */
export interface MetadataFormLabels {
  required: string;
  yes: string;
  no: string;
  selectPlaceholder: string;
  searchPlaceholder: string;
  searching: string;
  noResults: string;
  clear: string;
  addRow: string;
  removeRow: string;
  noRows: string;
  computed: string;
  unsupported: string;
}

export interface RegisteredComponentProps {
  record: Record<string, unknown>;
  metadata: { entity: string; form: string };
  ctx: RuleContext;
  props: Record<string, unknown>;
  readOnly: boolean;
  onChange: (changes: Record<string, unknown>) => void;
  /** Lookup titles from the API (`{ party_id: {…}, 'lines.account_id': {…} }`). */
  titles?: Record<string, Record<string, string>>;
  /** Field errors by path (`lines[1].debit`), already translated. */
  errors?: Record<string, string>;
}

/** Coded widgets metadata layouts may place by name (03 §6 "registered components"). */
export type ComponentRegistry = Record<string, ComponentType<RegisteredComponentProps>>;

export interface RendererBase {
  locale: Locale;
  labels: MetadataFormLabels;
}
