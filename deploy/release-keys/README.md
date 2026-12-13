# Release public keys

Public keys that a release build compiles into the runtime (docs/05 §3.1, P9-01/P9-04). These are
**public** keys, so they can be committed. Never put a private key here.

| File                | What                                                                                                                                             | From                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `license-keys.json` | License verification keys: `{kid: pem}`, or the answer of `GET /cp/v1/signing/keys` as it is (`license`, `package` and `release` keys are taken) | Control Plane console                                                    |
| `integrity.pub`     | Public key of the integrity manifests (P9-02): one or more PEM blocks                                                                            | `nexus-release integrity-key <dir>` (keep `integrity.key` secret, in CI) |
| `image-signing.pub` | cosign public key(s) the agent trusts for runtime images; several PEM blocks are allowed during a key rotation                                   | `cosign generate-key-pair` on the vendor build machine                   |

A production runtime trusts only the compiled-in keys. Key files next to the app
(`LICENSE_PUBLIC_KEYS_FILE`, `IMAGE_SIGNING_PUBLIC_KEYS_FILE`) work only in development. The
release workflow builds with `RELEASE=1`, which fails when any of these keys is missing (no license, package or release key, no image key or no integrity key).
