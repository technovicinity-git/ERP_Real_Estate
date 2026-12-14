// Types of review.mjs for its unit test.
export function toCsv(rows: readonly (readonly unknown[])[]): string;
export function parseCsv(text: string): string[][];
export function applyReview(
  rows: string[][],
  en: Record<string, string>,
  bn: Record<string, string>,
): { errors: string[]; changes?: [string, string][]; next?: Record<string, string> };
