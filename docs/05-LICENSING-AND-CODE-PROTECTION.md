# 05 — Licensing & Code Protection

## 0. Honest framing
If software runs on a machine where the client has root access, **no technical measure is unbreakable**. The goal is:
1. Make copying/reselling **expensive and pointless** (more effort than buying).
2. Make misuse **detectable and traceable** to the client who leaked it.
3. Make it **legally actionable** (contract + evidence).
4. Keep the most valuable parts **out of the client's hands** where possible.

We use **layers**. Each layer alone is weak; together they are strong.

| Layer | What | Section |
|---|---|---|
| L1 | Never ship source code; ship compiled, bundled, minified, obfuscated artifacts inside private Docker images | §2 |
| L2 | Signed license bound to the instance, verified at boot and periodically | §3 |
| L3 | Online activation + heartbeat with grace period | §4 |
| L4 | Signed config packages & plugins — features only exist if vendor signed them | §5 |
| L5 | Tamper detection & integrity checks | §6 |
| L6 | Per-client watermarking to trace leaks | §7 |
| L7 | Server-side dependence (vendor services the runtime needs) | §8 |
| L8 | Legal: EULA, contract clauses, escrow | §9 |

## 1. What each client gets
- Docker images pulled from **your private registry** with an instance-specific pull token (revocable).
- `license.lic` (signed JSON) and `install_id`.
- Config package(s), signed.
- No git access, no source, no build tooling, no Control Plane.

## 2. Build hardening (L1)

### 2.1 Backend (erp-api, worker, agent)
Pipeline in CI (never on client machines):
1. `tsc` type-check → `esbuild` bundle into a single **CommonJS** file per app (source is ESM; bytenode requires CJS) — tree-shaken, minified, no source maps shipped.
2. **Obfuscation** with `javascript-obfuscator` on the bundle — high settings (control-flow flattening, string array encoding, dead code injection) **for `packages/licensing`, `core-metadata` merger, and package verifier**; medium settings for the rest (performance matters).
3. **V8 bytecode** compilation using `bytenode` for the obfuscated bundle (source text is not present in the image; only `.jsc`). Pin Node version since bytecode is version-specific.
   - Alternative/addition: package as **Node.js Single Executable Application (SEA)** with the snapshot blob.
4. Image: **distroless** (`gcr.io/distroless/nodejs24-*`) for `erp-api` and `agent`: non-root user, no shell, read-only root filesystem. `erp-worker` needs Chromium for PDFs, so it uses a slim Playwright-based image — still non-root, read-only rootfs, bytecode only.
5. Strip: source maps, tests, `.d.ts`, comments, dev deps.
6. Sign images with **cosign**; runtime agent verifies signatures before upgrading.

### 2.2 Frontend (erp-web)
- Browser code is always visible to the user — accept it. Rule: **no business logic or secrets in the browser**; it is just a metadata renderer. Real rules live in the API.
- Next.js `output: 'standalone'`, `productionBrowserSourceMaps: false`, minified; server chunks obfuscated (medium).
- The UI without the licensed API is useless.

### 2.4 Built (P9-01 / P9-04)
- **`packages/release-tools`** (`nexus-release`, build-time only): `bundle <apps>` bundles each app's `tsc` output with esbuild into one minified CommonJS file per entry (erp-api: `server`, `db-migrate`, `db-seed`; erp-worker: `worker`; agent: `agent`), with no source maps and no comments. Our own files (apps, packages, modules) are obfuscated **file by file before bundling**: the **high** profile covers `packages/licensing`, the metadata merger (`core-metadata/merge`) and the package/overlay apply (`engine/metadata-apply`); the **medium** profile covers the rest. Third-party libraries are only minified. Native or optional packages (`@node-rs/argon2`, the Playwright driver) stay external: a generated `package.json` pins their exact versions and the image build installs them.
- Bytecode: `bytecode <dir>` compiles every entry to `.jsc`. The `.js` left behind is a two-line loader. Bytecode only runs on the Node that compiled it, so each image compiles **on its own runtime base**: distroless images compile on the matching `debug` variant (distroless ships Node 24.14; the repository pins 24.23 for development).
- `check <dir> --bytecode` is the AC check, and the image build fails on it. It fails on any of: `.ts` or `.d.ts` files, `.map` files, `sourceMappingURL` comments, an entry without `.jsc`, an entry still shipping source, or any function or class name of `packages/licensing` readable in a shipped file.
- Entry files can't use top-level `await`, because CommonJS bytecode has none. They run an `async main()` instead.
- **Release keys** (§3.1): `bundle --keys-dir deploy/release-keys --require-keys` compiles the license public keys (`license-keys.json`: the `license`, `package` and `release` keys; the release key verifies update offers, P9-06) and the cosign public key(s) (`image-signing.pub`) into `EMBEDDED_LICENSE_KEYS` / `EMBEDDED_IMAGE_SIGNING_KEYS`. Production trusts only those. CI builds with `RELEASE=1`, so a release without either key fails.
- **Image signatures**: `verifyImageSignature` in `packages/licensing` checks cosign "simple signing" signatures. It reads the `sha256-<digest>.sig` artifact in the same repository: the payload must name the image's digest, and the ECDSA P-256 signature must verify with a compiled-in key. The agent's `RegistryClient` fetches them through the registry's token flow; `agent verify-image <ref@sha256:…>` refuses an unsigned image or one signed with another key. This was verified against a real Distribution v3 registry and cosign v2.4.1.
- **erp-web:** Next.js standalone output with no browser source maps, minified. Its server chunks are **not obfuscated**. They hold no business rules or licence logic (the renderer only calls the API, §2.2), and rewriting Next's chunks risks breaking the framework. This is a deliberate deviation from "server chunks obfuscated (medium)" above.

### 2.3 Database
- Business data belongs to the client — do **not** encrypt their data to lock them in (legal and ethical risk). They must always be able to export their data.
- Protect **your IP** in the DB: system metadata tables contain the effective metadata which is derived from signed packages; tampering is detected (§6).
- Complex SQL (functions/views) is fine to ship; it is low-value IP compared to the platform.

## 3. License file (L2)

### 3.1 Format
```json
{
  "lid": "lic_01J...",
  "kid": "lic-2026-01",
  "clientId": "cl_01J...",
  "clientName": "ABC Properties Ltd.",
  "instanceId": "in_01J...",
  "installId": "inst_7f3c...",
  "fingerprint": "sha256:9a1b...",       // bound at activation
  "edition": "standard",
  "modules": ["core_admin","accounting","real_estate","crm","purchase","inventory","hr_payroll","bd_compliance","payments_sslcommerz"],
  "features": ["real_estate.construction","real_estate.rental","real_estate.landowner","accounting.budgets"],  // full explicit list of every enabled feature
  "disabledItems": ["report:re.landowner_allocation", "print:re.allotment_letter_v1"],
  "disabledFeatureData": { "hr_payroll": "readonly", "real_estate.agents": "hidden" },
  "limits": { "namedUsers": 50, "companies": 3, "branches": 10 },
  "issuedAt": "2026-12-01T00:00:00Z",
  "notBefore": "2026-12-01T00:00:00Z",
  "expiresAt": "2027-12-01T00:00:00Z",
  "heartbeat": { "intervalHours": 24 },
  "grace": { "expiryDays": 14, "heartbeatDays": 14 },
  "channel": "stable",
  "watermark": "wm_3c9e..."
}
```
Encoded as a **compact JWS** (EdDSA): `base64url(header).base64url(payload).base64url(ed25519_signature)` with header `{ "alg": "EdDSA", "kid": "lic-2026-01" }` (`kid` is also kept in the payload). Runtime embeds the **public keys** (several `kid`s for rotation) inside the obfuscated licensing module.

### 3.2 Fingerprint
`sha256(install_id + machine-id (/etc/machine-id) + DB system identifier (pg_control_system().system_identifier) + primary domain)`.
- `install_id` is random UUID generated at first install, stored in DB and in a volume file.
- In containers, `machine-id` is the **host's** `/etc/machine-id`, bind-mounted read-only into the `api` and `agent` containers by the installer — never the container's own id.
- Tolerance: fingerprint mismatch on 1 factor (e.g. VPS migrated) → requires **re-activation online** (vendor can approve). Mismatch without re-activation → read-only mode after grace.

### 3.3 Enforcement points
| Check | When | Failure behaviour |
|---|---|---|
| Signature valid | boot, every hour (in-memory) | Refuse to start / stop serving |
| Not expired | boot, every request (cached) | After `expiresAt` + `grace.expiryDays` → **read-only mode** |
| Module licensed | module load + route guard + metadata merge | Module not loaded; API 402 `MODULE_NOT_LICENSED` |
| Named users ≤ limit | creating/activating users | Block new active users |
| Companies ≤ limit | creating company | Block |
| Fingerprint matches | boot + heartbeat | Grace then read-only |
| Heartbeat recent | every hour | After `grace.heartbeatDays` with no successful heartbeat → read-only |

**Read-only mode**: users can log in, view, report, export; cannot create/edit/post. Banner shown to admins. **Never delete or encrypt client data.** This is enforceable and fair.

Guards are implemented in **multiple places** (boot, middleware, repository write path, worker job start) so removing one check is not enough.

## 4. Activation & heartbeat (L3)
```
Installer ──POST /v1/activate {licenseKey, installId, fingerprintFactors(hashed), domain, agentPublicKey}──► License server
          ◄── signed license (bound fingerprint + agent public key) + registry pull token
Agent (every 24h) ──POST /v1/heartbeat {lid, installId, fingerprint, version, packageVersion,
                     activeUsers, namedUsers, companies, nonce, ts} signed with agent key ──►
          ◄── {status: ok|renewed|revoked|reactivate, newLicense?, packages?, releases?, serverTime}
```
- The installer generates an **Ed25519 agent key pair** at install (private key in the `nexus-state` volume). The public key is bound to the license at activation; every heartbeat is signed with the private key.
- Heartbeat responses are signed by the server and include `serverTime` (detects clock rollback). The runtime stores the max-seen trusted time; if system time goes backwards beyond tolerance, it uses the stored time.
- Air-gapped clients (rare): offline activation via signed request/response files, shorter license term (e.g. 90 days), manual renewal.
- Duplicate detection: same `lid` heartbeating from two fingerprints → server marks suspicious, alerts vendor, may refuse renewal.

### 4.1 Built (P3-03 / P3-04)
- **Signing service** (`apps/control-api/src/signing/keyring.ts`): purposes `license | package | plugin | release`, each with its own Ed25519 keys and an active `kid` (`<purpose>-YYYYMMDD-xxxxxx`). `SigningKeyProvider` is the KMS seam (`activeKid`, `sign`, `keys`); `LocalFileKeyProvider` reads `CP_SIGNING_DIR/<purpose>/{<kid>.key.pem (mode 600), <kid>.pub.pem, active}`. Rotation: `pnpm --filter @nexus/control-api signing:new-key -- --purpose license` makes a new key active; old public keys keep verifying (a retired key may keep only its `.pub.pem`). `GET /cp/v1/signing/keys` lists the public keys for embedding in the runtime. A cloud-KMS provider is not built yet (it would add the provider's SDK — decided when production hosting is chosen).
- **JWS** (`@nexus/licensing`): `signJws` (signer callback, never a private key in the payload code), `verifyJws` (EdDSA only, `kid` lookup, `typ` binding: `nexus-license+jws`, `nexus-heartbeat+jws`), `canonicalJson`, `verifyDetached`; `LicensePayloadSchema` = §3.1 plus `agentPublicKey`; activation and heartbeat message schemas.
- **Issue / renew / revoke** (`src/licensing/service.ts`): issued from an **active** subscription of the instance's client whose selection still resolves; expires at the end of the chosen day in Asia/Dhaka (default: the subscription end); an **activation key** `NX-XXXXX-…` is returned once (only its SHA-256 is stored). Issuing supersedes the instance's live licenses; a renewal keeps the install binding (no re-activation). Revoke needs a reason. "Allow re-activation" lets one activation from a new fingerprint through.
- **Activation** `POST /v1/activate {licenseKey, installId, fingerprint, domain, agentPublicKey}`: unknown key → 404; revoked/superseded/expired → 403; bound to another fingerprint without approval → 409 + `fingerprint_mismatch` alert; else the license is re-signed with installId, fingerprint and agent key, the instance becomes `active`, every attempt is recorded.
- **Heartbeat** `POST /v1/heartbeat` (body §4, header `X-Agent-Signature` = Ed25519 over `canonicalJson(body)` with the bound agent key): bad signature → 401 + alert; `ts` more than 15 min off → 400; a nonce seen before → 409 + `replay` alert. Answer `{answer: <JWS nexus-heartbeat+jws>}` with `status` `ok | renewed (newLicense) | revoked | reactivate`, the request's `nonce` and `serverTime`. The same license from another fingerprint → `reactivate` and a **`duplicate_fingerprint`** alert when the bound machine heartbeated within 72 h (else `fingerprint_mismatch`); named users over the limit → `over_user_limit`. Alerts: `GET /cp/v1/alerts`, resolve with `POST /cp/v1/alerts/:id/resolve`.
- Heartbeats may also carry `dbSizeMb`, `diskFreeMb`, `diskTotalMb` (the agent reads the data disk with `statfs`), `errors24h` and `lastBackup {at, ok}` — all optional (since P9-07 the agent fills `lastBackup` from the host's backup status file: `at` is the last successful backup, and `ok` is false when the last run, the offsite upload or the restore test failed, or the last success is older than 36 h); they feed the monitoring rules (04 §6, P3-14). Since P9-02 they also carry `integrity {status: ok|failed, failedSince, problems}` (§6.1), which opens or resolves an `integrity_failed` alert.
- Not yet: the registry pull token at activation (P3-12/P3-14), offline activation files.

### 4.2 Built (P3-05 / P3-06)
- **Runtime license service** (`@nexus/licensing` `RuntimeLicense`, wired by `@nexus/engine` `loadRuntimeLicense`): reads the agent's state folder (`LICENSE_STATE_DIR`: `license.jws`, `heartbeat.jws`, `install-id`) and trusts only what verifies — the license JWS and the latest heartbeat-answer JWS (a hand-edited file counts as missing). `evaluateLicense` (pure): `invalid` (bad/missing license in production, not yet valid) · `grace` · `readonly`; reasons `expired` (grace `expiryDays`, then read-only), `heartbeat_overdue` (two intervals without a good answer → grace, `heartbeatDays` → read-only), `not_activated` / `fingerprint_mismatch` (incl. a `reactivate` answer: grace, then read-only), `revoked` (read-only at once), `clock_rollback`. **Trusted time**: the system clock unless it is more than 5 min behind the largest time seen (the stored max-seen, the last signed `serverTime`). The database half (identity for the fingerprint, max-seen) lives in `license_clock` behind `nexus_license_state()` / `nexus_license_seen(ts)` (06). **Fingerprint** = sha256(install-id, host machine-id (`MACHINE_ID_FILE`, default `/etc/machine-id`), DB system identifier (or the stored random identity when `pg_control_system()` isn't readable), `PRIMARY_DOMAIN`).
- **Keys**: production verifies with the keys compiled into the release (`EMBEDDED_LICENSE_KEYS`, filled by the release build); development/tests may point `LICENSE_PUBLIC_KEYS_FILE` at a JSON `{kid: pem}` (e.g. from `GET /cp/v1/signing/keys`). Without a license outside production the runtime runs in **dev mode** (everything on, as before).
- **Guards** (several places, 05 §3.3): erp-api and erp-worker refuse to start when invalid; the module set is the license's (`modulesForLicense`; a deselected module answers 402 `MODULE_NOT_LICENSED`); the API middleware refuses writes in read-only mode (402 `LICENSE_READONLY`; `/auth/*` stays open so users can sign in); every repository write asks again (`@nexus/db` `setWriteGuard`); every worker job checks first; creating/activating users beyond `limits.namedUsers` → 402 `LIMIT_REACHED`; `db:migrate` and `meta:apply` use the license's modules. `/auth/me` carries `license {mode, state, reasons, expiresAt, graceUntil}`; erp-web shows read-only to everyone and the grace period to holders of `system.license.view_keys`. The license is re-read every minute (renewals); a new module selection takes effect on restart.
- **Agent** (`apps/agent`): `agent activate <KEY>` (binds install-id, fingerprint — computed exactly as erp-api does — domain and its Ed25519 key; stores the bound license), `agent heartbeat`, `agent run` (heartbeat every license interval, retry after 15 min when offline; package poll every `AGENT_PACKAGE_POLL_MIN`). A heartbeat answer is stored only if it verifies, belongs to the license and echoes our nonce; a `renewed` license is verified and installed. Writes in the state folder are atomic (temp + rename). The agent key is created on first use (`agent.key.pem`, mode 600).

## 5. Signed packages & plugins (L4)
- Config packages, plugins and release manifests are signed with separate keys.
- Runtime **refuses** unsigned/modified overlays. Since all customization comes from your Studio, a pirate copy cannot be customized for a new client without your signing key — this alone kills most resale value.
- Package includes `instanceId`; a package for client A will not install on client B.

## 6. Tamper detection (L5)
- At build time, compute hashes of critical bundles; embed a signed manifest in the image. At boot the runtime verifies its own files against the manifest (bundle self-check), and the agent re-checks periodically.
- `meta_effective` table stores `hash` + signature of the package that produced it; on boot, recompute and compare. DB tampering with metadata → refuse metadata, reload from last valid package.
- License state cached in DB is HMAC'd with a key derived from license + install id.
- Detection events are reported in heartbeat (`integrity: failed`) rather than crashing immediately (avoid giving attackers a clear signal), and lead to read-only after a delay.

### 6.1 Built (P9-02)
- **Integrity manifest.** The image build writes `integrity.jws` in each app folder after the bytecode step (`nexus-release integrity <dirs> --key …`, Dockerfile). It lists the SHA-256 of every file and is signed with the **integrity key** (EdDSA, kid `integrity-<12 hex>`, `typ nexus-integrity+jws`). Without a key the build writes an unsigned `integrity.json` (development builds). `RELEASE=1` requires the key, and the release check (`check --integrity`) fails without a manifest.
- **Self-check.** erp-api, erp-worker and the agent (`agent run`) check their own folder at start and every 6 hours (`startIntegrityChecks` in `@nexus/engine`). A check reports:
  - code files (`.js .cjs .mjs .jsc .node .json`) that are modified, missing or added;
  - a manifest whose signature doesn't verify with the compiled-in key (`EMBEDDED_INTEGRITY_KEYS`; development: `INTEGRITY_PUBLIC_KEYS_FILE`).

  In production a missing or unsigned manifest is a failure. A development run without a manifest is `skipped` and records nothing.
- **Recorded, not crashed.** Results go to `integrity_state`, one row per component (`erp-api | erp-worker | agent | metadata`). The app role reaches it only through `nexus_integrity_report()` and `nexus_integrity_state()` (SECURITY DEFINER, core migration 0022). The first failure time is kept until a clean check.
- **Delayed read-only.** `evaluateLicense` adds the reason `integrity_failed` and turns read-only `grace.heartbeatDays` (default 14) after the first failure. Nothing is shown before that, so an attacker gets no clear signal. A clean check brings the license back.
- **Reported to the vendor.** The heartbeat carries `integrity {status, failedSince, problems ≤ 50}`. control-api keeps one open **critical** `integrity_failed` alert per instance, resolved by the first heartbeat that reports clean (control migration 0006).
- **Metadata verification.** `meta_packages.signed` keeps the package JWS the agent installed. In a licensed install, erp-api and the worker re-verify the stored token on every load (package key, instance, version) and **use the overlay from the token**:
  - an overlay edited in the database is reported (component `metadata`) and ignored;
  - a package whose token doesn't verify is refused, and the newest older package that verifies is used (up to 5 back), else the base metadata.

  Dev mode trusts the rows. This path skips the Valkey metadata cache.
- **Upgrade note.** Packages installed before P9-02 have no `signed` copy and are refused in a licensed install. Publish once more from the Studio after upgrading.
- **Deviations from the list above.**
  - No `meta_effective` table: effective metadata is merged in memory from the verified package.
  - No HMAC of license state in the database: the license state lives in signed files in the agent's state folder, and the database holds only the identity and the max-seen time behind SECURITY DEFINER functions. An HMAC key the runtime itself holds would add nothing against someone who controls the runtime.
  - erp-web has no integrity manifest (Next.js server chunks, §2.4). Its files are covered by the image signature (P9-04).

## 7. Watermarking (L6)
- Each client build/license carries a unique `watermark`. The runtime embeds it in: HTTP response header hash (`X-Nexus-Build`), generated PDFs metadata, HTML meta tag, and in subtle, stable form in the JS bundle served to that client (per-instance build hash).
- If a copy appears elsewhere, the watermark identifies the source client → contract enforcement.

### 7.1 Built (P9-03)
- **Build tag** = `<runtime version>+<watermark>`. The watermark is the license's `watermark` (`wm_<16 hex>`, generated per license by the control plane). It reads `dev` in dev mode and `unlicensed` without a valid license.
- **API:** `X-Nexus-Build` on every erp-api response, and `GET /api/v1/build` → `{build}` (no session).
- **PDFs:** every PDF the worker prints (print templates, report PDFs, scheduled reports) gets these document information entries:
  - Creator `Nexus ERP`;
  - Producer `Nexus ERP <version> (Chromium)`;
  - Keywords `nexus-build:<tag>`;
  - a custom `/NexusBuild` entry.

  They are written as a PDF incremental update by `stampPdfInfo` in `@nexus/core-print` (in-house, no dependency). The original bytes, the title and the dates are kept.
- **Pages:** erp-web renders `<meta name="nexus-build" content="<tag>">` on every page. The root layout reads it server-side from erp-api (`ERP_API_URL`), caches it for 10 minutes, and renders without it when the API doesn't answer within 1.5 s.
- **Deviation:** no per-instance hash inside the JS bundle. All clients run the same signed images (P9-04); a per-client bundle would need a per-client image build and signature. The header, PDF entries and meta tag carry the watermark instead.

## 8. Server-side dependence (L7)
Services that live only on vendor cloud and are called by runtime (optional but recommended):
- License heartbeat & renewal (required).
- Package & release distribution (required for updates).
- Value services: SMS gateway relay, BD holiday/tax-rate updates, currency rates, PDF letterhead fonts, backup offsite storage. A pirate copy loses these.

Avoid making core daily operations depend on vendor uptime (grace period covers outages).

## 9. Legal layer (L8)
Include in contract / EULA (get a Bangladeshi lawyer to draft):
- License, not sale. Non-transferable; no sublicensing/resale; no reverse engineering, decompiling, or circumvention of license controls.
- Software deployed on client VPS remains vendor IP; client grants vendor right to receive heartbeat telemetry (list exactly what is sent; no business data).
- Remedies: liquidated damages for unauthorized copies; termination; injunction.
- Data ownership: client owns their data; vendor provides export on termination (good faith builds trust and legal standing).
- Source code escrow option for large clients (code with an escrow agent, released only if vendor goes out of business) — wins enterprise deals without exposing code.
- Copyright registration of the software in Bangladesh (Copyright Office) to strengthen enforcement.
- Staff/developer NDAs and IP assignment agreements (important when other developers join).

**Built (P3-12 / P3-13) — packages**: the control plane signs `{instanceId, version, overlay, requiresRuntime, hash, publishedAt, notes, kid}` with a **package** key (`nexus-package+jws`). `verifyPackage` (runtime): signature, a `package-…` key (purpose), `instanceId` = the license's, `version` > installed, runtime satisfies `requiresRuntime`, and the overlay still hashes to `hash` — otherwise `PackageError` (`bad_signature`, `wrong_key`, `wrong_instance`, `not_newer`, `runtime_mismatch`, `hash_mismatch`, `malformed`) and nothing is installed. The agent fetches with `GET /v1/packages/:instanceId/latest?after=N` (agent-signed headers `X-Agent-Lid/Ts/Nonce/Signature`, ±15 min), installs with `applyPackage` (owner connection, merged with the **licensed** base — a package can never enable anything) and reports `POST /v1/packages/:instanceId/status {applied|failed}`.

## 10. Implementation package `packages/licensing`
```ts
export interface LicenseService {
  load(): Promise<void>;                     // read + verify file + DB state
  assertActive(mode?: 'read'|'write'): void; // throws LicenseError
  hasModule(key: string): boolean;
  hasFeature(key: string): boolean;
  limit(key: 'namedUsers'|'companies'|'branches'): number;
  status(): { state: 'active'|'grace'|'readonly'|'invalid'; reason?: string; expiresAt: Date };
  onChange(cb: (s) => void): void;
}
```
Middlewares: `licenseGuard('write')` on all mutating routes; `moduleGuard('real_estate')` on module routers. Worker checks before each job. Repository `write()` asserts again.

## 11. Threat checklist
| Threat | Mitigation |
|---|---|
| Copy Docker images to another server | Fingerprint binding, activation, duplicate heartbeat detection, watermark |
| Patch out license check | Obfuscation + bytecode + multiple check sites + integrity self-check + signed packages needed for customization anyway |
| Enable unpaid modules via DB edit | Modules come from signed license, not DB; metadata from signed packages |
| Block heartbeat (firewall) | Grace → read-only |
| Roll back system clock | Trusted time from signed server responses, monotonic stored time |
| Resell to another company | Cannot customize without Studio signing keys; watermark trace; contract |
| Insider (your developer) leaks source | Access control, NDAs, signing keys in KMS (developers cannot sign), audit |
| Steal signing keys | KMS/HSM, separate keys per purpose, rotation via `kid` |
