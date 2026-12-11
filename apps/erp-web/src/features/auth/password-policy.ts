// Mirrors @nexus/core-auth PASSWORD_MIN_LENGTH (09 §1) for instant feedback; the server
// re-checks. Kept here so the browser bundle doesn't pull in the argon2 package.
export const PASSWORD_MIN = 10;
