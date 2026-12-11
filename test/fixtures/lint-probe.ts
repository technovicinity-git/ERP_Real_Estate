// Deliberately violates lint rules. Used only by test/workspace.test.ts to prove the
// shared ESLint config enforces them. Globally ignored by eslint.config.js.
import { Building } from 'lucide-react';

export const icon: unknown = Building;

export function parse(input: any): string {
  return String(input);
}

export function fireAndForget(): void {
  Promise.resolve(1);
}
