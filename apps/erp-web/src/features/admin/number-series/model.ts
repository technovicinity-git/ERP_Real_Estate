// Pure helpers of the Number series screen (P1-09): message keys for format problems, the {FY}
// style examples and token insertion — kept out of the components so they are unit-tested.
import type { FiscalYearLabelValue, FormatProblem, ResetPolicyValue } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';

export const RESET_KEYS: Record<ResetPolicyValue, MessageKey> = {
  never: 'admin.numbering.reset.never',
  yearly: 'admin.numbering.reset.yearly',
  fiscal_yearly: 'admin.numbering.reset.fiscalYearly',
  monthly: 'admin.numbering.reset.monthly',
};

/** How each `{FY}` style prints FY 2026-27 (July start). */
export const FY_EXAMPLES: Record<FiscalYearLabelValue, string> = {
  long: '2026-27',
  full: '2026-2027',
  compact: '2627',
  fy_end: 'FY27',
  start: '2026',
};

export const TOKENS = [
  { token: '{PREFIX}', key: 'admin.numbering.token.prefix' },
  { token: '{CO}', key: 'admin.numbering.token.co' },
  { token: '{BR}', key: 'admin.numbering.token.br' },
  { token: '{PRJ}', key: 'admin.numbering.token.prj' },
  { token: '{FY}', key: 'admin.numbering.token.fy' },
  { token: '{YYYY}', key: 'admin.numbering.token.yyyy' },
  { token: '{YY}', key: 'admin.numbering.token.yy' },
  { token: '{MM}', key: 'admin.numbering.token.mm' },
  { token: '{#####}', key: 'admin.numbering.token.counter' },
] as const satisfies readonly { token: string; key: MessageKey }[];

const PROBLEM_KEYS: Record<string, MessageKey> = {
  empty: 'admin.numbering.problem.empty',
  too_long: 'admin.numbering.problem.tooLong',
  invalid_character: 'admin.numbering.problem.invalidCharacter',
  unknown_token: 'admin.numbering.problem.unknownToken',
  counter_missing: 'admin.numbering.problem.counterMissing',
  counter_repeated: 'admin.numbering.problem.counterRepeated',
  counter_width: 'admin.numbering.problem.counterWidth',
  period_missing: 'admin.numbering.problem.periodMissing',
  branch_missing: 'admin.numbering.problem.branchMissing',
  unknown_document_type: 'admin.numbering.problem.unknownDocumentType',
};

/** The message key for a format problem (unknown codes fall back to a generic one). */
export function problemKey(problem: Pick<FormatProblem, 'code'>): MessageKey {
  return PROBLEM_KEYS[problem.code] ?? 'admin.numbering.problem.invalid';
}

/**
 * Inserts a token at the caret (or replaces the selection); returns the new value and where the
 * caret goes. Without a caret position the token is appended.
 */
export function insertToken(
  value: string,
  token: string,
  start: number | null,
  end: number | null,
): { value: string; caret: number } {
  const from = start ?? value.length;
  const to = end ?? from;
  return { value: value.slice(0, from) + token + value.slice(to), caret: from + token.length };
}
