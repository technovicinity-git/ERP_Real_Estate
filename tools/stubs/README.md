# Dependency stubs

Local packages that replace a transitive dependency through `overrides` in `pnpm-workspace.yaml`
(docs/11 §7). Each one says why in its `package.json` description.

| Stub          | Replaces                                   | Why                                                                                                                                                                                                      |
| ------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vercel-blob` | `@vercel/blob` (via javascript-obfuscator) | Only the obfuscator's cloud "Pro API" uses it to upload code; the release build obfuscates locally and must never send source anywhere (P9-08). Also removes three packages pnpm's trust policy flagged. |
