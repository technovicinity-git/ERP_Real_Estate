// Idempotency keys for money-posting actions (07 §1, 11 §3.3 rule 6): one key per user
// action, so a double-click or a network retry of the same submit is applied only once.
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
