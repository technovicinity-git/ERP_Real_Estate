// Query keys for the signed-in user (11 §3.3 rule 2).
export const authKeys = {
  all: ['auth'] as const,
  me: () => [...authKeys.all, 'me'] as const,
};
