# 10 — Deployment & DevOps

## 1. Environments
| Env | Purpose |
|---|---|
| local | Docker Compose (`compose.yaml`): postgres 16, valkey 8.1, mailpit, rustfs (S3); apps run with `pnpm dev` — see §1.1 |
| ci | Ephemeral DB for tests |
| staging (vendor) | Control plane staging + demo runtime instances |
| production control plane | Vendor cloud (e.g. a managed K8s or 2 VMs + managed Postgres) |
| client VPS | Docker Compose stack installed by installer |
| SaaS | Same images; one stack per client (simplest, safest) or shared multi-tenant cluster later |

### 1.1 Local development
`compose.yaml` at the repo root (project `nexus-dev`) runs only backing services; apps run on the host. Settings come from `.env` (copy `.env.example`); every variable has a matching default in `compose.yaml`, so it also starts without `.env`. All ports bind to `127.0.0.1`. Credentials are dev-only.

| Service | Image | Host port(s) | Notes |
|---|---|---|---|
| `postgres` | `postgres:16.16` | 5432 | Databases `nexus` (runtime) and `nexus_control` (control plane), and the app roles `nexus_app`/`nexus_api` (06 §1) — all created by `infra/dev/postgres/init`. Apps use `DATABASE_URL` (`nexus_api`); migrations use `MIGRATION_DATABASE_URL` (owner): `pnpm --filter @nexus/erp-api db:migrate` |
| `valkey` | `valkey/valkey:8.1` | 6379 | Password-protected, AOF persistence; apps connect with `redis://` URLs. erp-api needs it from P1-02 (login rate limit, failure counters; `/readyz` checks it) |
| `mailpit` | `axllent/mailpit` | 1025 (SMTP), 8025 (UI) | Catches all outgoing email: http://localhost:8025 — erp-api sends password-reset codes there from P1-03 (`SMTP_HOST`/`SMTP_PORT`) |
| `s3` | `rustfs/rustfs` | 9000 (S3), 9001 (console) | S3-compatible storage; console http://localhost:9001. Replaces MinIO, which is discontinued |
| `clamav` | `clamav/clamav:1.4.3` | 3310 | **Optional** antivirus for uploads (profile `antivirus`, ~1 GB RAM): `docker compose --profile antivirus up -d clamav`, then `CLAMAV_HOST=localhost`. Free and open source; erp-api talks to it over TCP with its own clamd client (P1-08) |
| `s3-init` | `amazon/aws-cli` | — | One-shot (profile `setup`): creates bucket `S3_BUCKET` if missing. Kept out of the default profile because `docker compose up --wait` fails on any exited container, even exit 0 |

Exact image pins: `11-CODING-STANDARDS.md §7`. Commands: `pnpm dev:up` (starts, waits until every service is healthy, then runs `s3-init`), then `pnpm --filter @nexus/erp-api db:migrate` and `pnpm --filter @nexus/erp-api db:seed` (first-run tenant/company/super admin, idempotent), `pnpm dev:ps`, `pnpm dev:logs`, `pnpm dev:down`, `pnpm dev:reset` (**deletes all local data volumes**). `POSTGRES_*`/`APP_DB_PASSWORD` values and the init scripts only apply when the data volume is first created — run `pnpm dev:reset` after changing them (and once after pulling P0-04, which added the app roles). CI runs the same stack (`dev-stack` job) on every PR.

Apps on the host: `pnpm dev` (all), or per app — erp-api `pnpm --filter @nexus/erp-api dev` (http://localhost:4000), erp-web `pnpm --filter @nexus/erp-web dev` (http://localhost:3000), control-api `pnpm --filter @nexus/control-api dev` (http://localhost:4100; first `db:migrate` and `vendor:create-owner -- --name … --email …`), control-web `pnpm --filter @nexus/control-web dev` (http://localhost:3001, proxies `/cp/*`). Signing keys for licenses: `pnpm --filter @nexus/control-api signing:new-key -- --purpose license` (and `package`) once, into `CP_SIGNING_DIR` (default `./data/signing`, git-ignored; production: an encrypted vault volume or a KMS provider). control-web E2E runs on port 3200 (`apps/control-web/test-results/screenshots/`). E2E: `pnpm test:e2e` builds erp-web and runs Playwright against `next start` on port 3100 (desktop 1366×768, tablet, phone); EN/BN screenshots land in `apps/erp-web/test-results/screenshots/` and are uploaded by the CI `e2e` job. One-time setup: `pnpm --filter @nexus/erp-web exec playwright install chromium`.

## 2. Client VPS requirements
- Ubuntu 22.04/24.04 LTS, 4 vCPU, 8 GB RAM, 100 GB SSD minimum (≈50 users); 8 vCPU/16 GB for 150+ users.
- Docker Engine 24+ & compose plugin (installer can install).
- Domain pointing to VPS (for TLS); outbound HTTPS to vendor endpoints (license, registry).
- **CPU:** x64 (Intel/AMD) or arm64 (e.g. Ampere, Graviton). Every image and the `nexus` tool are published for both (P9-08); `install` and `doctor` check the CPU type.

### 2.1 Oracle Cloud Always Free (arm64, no monthly cost)
Oracle's Always Free tier includes Ampere A1 capacity (up to 4 OCPU and 24 GB RAM in total, 200 GB of block storage), which runs the whole stack for a small client, a demo or a pilot. Oracle's limits and idle-instance rules change; check them before promising it to a client. Free instances can be reclaimed by Oracle when idle, so use it for demos and pilots, and keep the offsite backup (§6.1) on.
1. Create an instance: shape **VM.Standard.A1.Flex** (4 OCPU / 24 GB, or at least 2 OCPU / 12 GB), image **Ubuntu 24.04** (aarch64), boot volume 100 GB or more. Keep the SSH key.
2. Open the ports: in the instance's VCN **security list** (or network security group) add ingress rules for TCP 80 and 443 from 0.0.0.0/0. Oracle's Ubuntu images also ship host firewall rules that reject new connections except SSH; Docker inserts its own rules ahead of them for the published ports, but if the site does not answer, add `sudo iptables -I INPUT 6 -p tcp -m multiport --dports 80,443 -m state --state NEW -j ACCEPT` and `sudo netfilter-persistent save`.
3. Point the client's domain (an A record) at the instance's public IP.
4. Download `nexus-<version>-linux-arm64` and its `.sha256`, check it (`sha256sum -c`), make it executable and run `sudo ./nexus install …` as on any server (§4.0).

## 3. Runtime stack (docker-compose.yml, generated by installer)
```
services:
  proxy:    caddy:2         (TLS, reverse proxy, security headers)
  web:      registry.nexus.example/erp-web@sha256:...
  api:      registry.nexus.example/erp-api@sha256:...    (distroless; host /etc/machine-id mounted :ro)
  worker:   registry.nexus.example/erp-worker@sha256:... (Playwright/Chromium base, for PDFs)
  agent:    registry.nexus.example/erp-agent@sha256:...  (license heartbeat, updates, backups; host /etc/machine-id mounted :ro)
  postgres: postgres:16 (volume pgdata; tuned config; pinned by digest per release)
  valkey:   valkey/valkey:8.1 (appendonly yes; Redis-compatible, BSD licence)
volumes: pgdata, redisdata, files, backups, nexus-state (install_id, license)
```
All containers: non-root, read-only rootfs (except volumes), restart unless-stopped, health checks, resource limits.

**Secrets and mail for `api` (P1-03):** `AUTH_SECRET_KEY` — 32 random bytes, base64, **generated per installation** by the installer and kept in the secret store; it encrypts MFA secrets and keys the one-time-code HMACs, so losing it disables every user's MFA (they recover with an admin reset) and changing it invalidates them. The API refuses to start in production with the example key from `.env.example`. Outgoing e-mail: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` (implicit TLS, 465), `SMTP_USER`/`SMTP_PASS`, `MAIL_FROM` — the client's SMTP relay; it is checked once at startup (warning in the log), not by `/readyz`, so a mail outage never takes sign-in down. **Since P1-10 this is only the fallback:** clients set up their own e-mail and SMS providers in Settings → Integrations (stored encrypted in the database); `SMTP_*` is used only while no e-mail provider is enabled. `erp-worker` delivers queued messages and needs `AUTH_SECRET_KEY` and the same `SMTP_*`/`MAIL_FROM`.

### 3.1 Built (P9-01 / P9-04): images and the runtime compose
- **Images:** one Dockerfile, `deploy/images/Dockerfile`, with one target per image. Base images are pinned by digest.
  - `erp-api` and `agent`: distroless `nodejs24-debian13:nonroot`, bytecode only, no shell.
  - `erp-worker`: Node `trixie-slim` plus Playwright Chromium, user `node`, bytecode only. Chromium runs with Playwright's defaults and needs `shm_size: 1gb`. Since P9-08 the image build applies every Debian update, removes the X server Playwright adds for headed runs (the worker is headless only) and removes npm and corepack (the worker installs nothing).
  - **Two CPU types** since P9-08: every image is a multi-platform index for linux/amd64 and linux/arm64, and Docker pulls the server's own. The JavaScript is built once on the build machine's CPU (`--platform=$BUILDPLATFORM`); the target platform gets its own native packages (argon2 by `npm install --cpu`, erp-web's sharp swapped by `release-tools/scripts/retarget-natives.cjs`), bytecode compiled on its own Node, Chromium, and the installer executable. The digest kept for a release, and signed, is the index. Local ARM build: `docker buildx build --platform linux/arm64 --load -f deploy/images/Dockerfile --target erp-api .` (emulated on an x64 PC).
  - Debian 13 since P9-08: the Debian 12 distroless images carried OpenSSL and glibc advisories that Debian 13 does not (§7.2).
  - `erp-web`: distroless with the Next.js standalone server.
  - `pgbouncer` (P9-09): Debian 13 slim with Debian's PgBouncer package. `deploy/images/pgbouncer-entrypoint.sh` writes the configuration from the environment: transaction pooling, SCRAM authentication, port 6432, run as user `postgres`. We build it ourselves because the public PgBouncer images carried fixable HIGH and CRITICAL advisories (§7.2).

  Build from the repository root:

  ```
  docker build -f deploy/images/Dockerfile --target erp-api .
  ```

  Add `--build-arg RELEASE=1` for a release: it needs `deploy/release-keys`.
- **Runtime compose:** `deploy/runtime/compose.yaml`; the installer embeds it and writes it to the install folder (P9-05). Images come from `NEXUS_IMAGE_ERP_API|ERP_WORKER|ERP_WEB|AGENT|PGBOUNCER` (client installs: pinned by digest; default `nexus/<image>:local`). `compose.build.yaml` adds the build sections for a PC that builds from this repository. It runs:
  - postgres, valkey and caddy;
  - one-shot `migrate` and `seed` jobs from the erp-api image;
  - api (`API_REPLICAS` copies; Caddy finds each one through Docker's DNS), worker and web;
  - the agent, under the `licensed` profile;
  - PgBouncer, under the `pgbouncer` profile (§9).

  Every app container has a read-only root filesystem, `no-new-privileges` and log rotation. Caddy routes `/api/*` to the API and everything else to the web app.
- **Run anywhere with Docker** (a test or demo PC; the machine needs only Docker):

  ```
  cp deploy/runtime/.env.example deploy/runtime/.env
  docker compose -f deploy/runtime/compose.yaml -f deploy/runtime/compose.build.yaml up -d --build
  ```

  Then open http://localhost:8080 and sign in as `admin` with `SEED_ADMIN_PASSWORD`. You must change it at first login. Without a license the stack runs in **dev mode** (`NEXUS_ENV=development`, every module on). For a real install set `NEXUS_ENV=production`, real secrets, `SITE_ADDRESS=erp.client.com` (Caddy gets the TLS certificate) and the license. Verified: migrate and seed exit 0, api `/readyz` is ready, sign-in through the proxy works, and Chromium renders a PDF in the read-only worker.

## 4. Installer CLI (`apps/installer`, Node SEA binary)
```
nexus install   --license-key XXXX --domain erp.client.com --email admin@client.com
nexus status
nexus update    [--version x.y.z]   (normally automatic via agent)
nexus backup    now | list | restore <id>
nexus doctor    (checks disk, ports, DNS, TLS, license, DB)
nexus support-token
nexus uninstall (keeps data unless --purge with confirmation)
```
Install steps: check OS/resources → install Docker if missing → activate license (online) → login to private registry with instance token → write compose + `.env` (generated secrets) → pull images (verify cosign signatures) → start postgres/redis → run migrations → create super admin (prints one-time password) → download & apply latest config package → start all → health check → print URL.

### 4.0 Built (P9-05): the `nexus` server tool
- **What it is:** `apps/installer`, a single Linux binary. The release workflow builds it with the Dockerfile `installer` target: an esbuild CommonJS bundle, obfuscated, with the release keys compiled in, made into a Node single executable (SEA, blob injected with postject at build time). It is uploaded as `nexus-<version>-linux-x64` and `nexus-<version>-linux-arm64`, each with a `.sha256` (P9-08). The compose file, Caddyfile and PostgreSQL init script are **embedded** (`pnpm --filter @nexus/installer assets` regenerates `src/assets.generated.ts`; a unit test fails when they drift from `deploy/runtime`).
- **Install folder** (default `/opt/nexus`, `--dir`): `compose.yaml`, `Caddyfile`, `postgres-init/`, `.env` (0600, generated secrets), `compose.override.yaml` (host `/etc/machine-id` into api and agent), `installer.json` (version, mode, images, update history), `backups/`, `support/`.
- **`nexus install`** (`--license-key --domain --email --company --company-code --registry-user --registry-token`; the token can also come from `NEXUS_REGISTRY_TOKEN`). The steps:
  1. Host checks: OS, CPU, memory, disk, Docker 24+, compose 2.20+, both proxy ports free. Docker is installed with get.docker.com when it is missing.
  2. `docker login --password-stdin` with the instance's pull token.
  3. Each image's tag is resolved to a digest and its cosign signature checked with the compiled-in key. Nothing unsigned is written.
  4. The stack files and `.env` are written, and the images pulled.
  5. PostgreSQL and Valkey start; `db-migrate --core-only` runs, then `agent activate <key>` (the fingerprint needs the database identity), then the full migration for the licensed modules.
  6. Seed: tenant, company and super admin. Names are passed to the job and never stored; the one-time password is printed once.
  7. `agent sync` (first heartbeat and the latest config package), then everything starts and must be healthy (`up --wait`).
  8. `installer.json` is written and the update timer installed; the address and password are printed.
- **Performance settings** (P9-09): `install` writes the §9 keys sized for the server's memory and CPUs. `--pgbouncer` turns on connection pooling. `nexus update` adds any key an older install lacks and never changes a value already set.
- **Development install:** `--dev --images-tag <tag>` uses locally built images, plain http, no license or agent. `--project` sets the compose project (default `nexus`) so a second install (staging, tests) can run on one host.
- **Other commands:**
  - `status [--json]`: version, services, license and integrity (through `agent status`), the latest backup and update.
  - `doctor`: host checks, every service healthy, disk free, DNS, TLS days left, license, integrity, backup age. It exits 1 on a failure.
  - `backup now [label] | list | restore <id>`: see §6. `restore` asks for confirmation (`--yes`), checks the archives' SHA-256, stops the app, restores the database and files, and starts again.
  - Since P9-07 also `backup verify [id] | delete <id> | prune | schedule [--time HH:MM] | off | scheduled [--verify] | list --offsite | fetch <id> [--backup-key]` and `backup offsite setup | test | off` (§6.1); `nexus backup help` lists them. `doctor --verify-backup` runs the restore test.
  - `support-token`: writes `support/NX-SUP-XXXXXXXX.txt` (status, doctor, installer.json, the last 500 log lines of each service) with every secret of `.env` replaced by `***`, and prints the code to give support.
  - `uninstall`: compose down, data kept. `--purge` deletes volumes and the folder after the operator types the domain.
- **Output:** secrets of `.env` are masked in everything the tool prints. Exit codes: 0 ok, 1 doctor failure or a rolled-back update, 2 an operator-fixable error (with a hint), 3 an unexpected error.
- **Verified:** unit tests with a scripted Docker; a real development install, update and rollback with Docker on a PC (§5.1). The AC "fresh Ubuntu VM in < 15 min" needs a published release and a VM: run it with the first release.

## 4.1 License and agent (P3-05 / P3-06)
erp-api, erp-worker and the agent share the license state folder `LICENSE_STATE_DIR` (a volume in production; locally use an absolute path if you run them from different folders) and `PRIMARY_DOMAIN`. Production verifies licenses only with the keys built into the release; development can use `LICENSE_PUBLIC_KEYS_FILE`. Without a license file outside production the runtime runs in dev mode. Agent (`apps/agent`, its own container): `CONTROL_PLANE_URL`, `DATABASE_URL` (usage counts), `MIGRATION_DATABASE_URL` (package installs), `ERP_TENANT_CODE`; commands `pnpm --filter @nexus/agent activate -- <KEY>`, `heartbeat`, `start` (= `run`). The installer bind-mounts the host's `/etc/machine-id` into api and agent (`MACHINE_ID_FILE`).

## 5. Updates
Agent checks control plane daily (or on admin click / push):
1. New release allowed for this instance's channel and license valid.
2. Pre-update backup (pg_dump custom format + files snapshot).
3. Pull images by digest, verify signature.
4. Run migrations in a maintenance window (maintenance page via proxy).
5. Start new containers, health check `/readyz` for 2 min.
6. Failure → restore previous images; if migration ran, restore DB from pre-update backup; report to control plane.
Migrations must be **backward compatible for one version** (expand/contract pattern) to make rollback safe.

### 5.1 Built (P9-06): update with backup and automatic rollback
- **Who does what.** Updates run **on the host**, by `nexus update`. A systemd timer runs `nexus update --auto` every night at 03:30 Asia/Dhaka with a random delay of up to 45 min; `NEXUS_AUTO_UPDATE=false` in `.env` turns timer runs off. The agent container never gets the Docker socket. Instead `agent release-check --current <v> [--version <v>]` asks the control plane (`GET /v1/releases/:instanceId/latest`, agent-signed). It accepts an offer only when the license is active or in grace, the manifest verifies with the compiled-in **release key** (`nexus-release+jws`), all five images are pinned by digest, and the version is newer. It prints the answer as a `@@nexus-result <json>` line.
- **Steps:**
  1. Lock: one update or restore at a time.
  2. Check each offered digest's cosign signature, then pull by digest.
  3. Stop api, worker, web and agent. The proxy keeps running and answers with a maintenance page (EN/BN, refresh 30 s); `/api` answers 503 `MAINTENANCE` with `Retry-After`.
  4. Back up (§6) **while nothing writes**. No backup, no update: the app starts again unchanged.
  5. Switch `NEXUS_IMAGE_*` and `NEXUS_VERSION` in `.env`, migrate, start and wait up to 2 minutes for every health check.
  6. On a failed migration or health check: previous images back, database dropped and restored from the pre-update backup (`pg_restore --create`), and start again. The result is `rolled_back`, or `failed` when even the rollback is unhealthy.
  7. Report: `agent release-report <version> applied|rolled_back|failed --from --backup [--error]` → `POST /v1/releases/:instanceId/status`. The control plane keeps `instance_updates` and opens a critical `update_failed` alert, which an applied update closes. The console shows the update history on the instance page.
- **Verified** on Docker: a development install updated to working images (applied), then to an image that never becomes healthy. It rolled back to the previous images with the database restored, and data written before the update was still there.

## 6. Backups
- Nightly `pg_dump -Fc` + files tar, retention 14 daily / 8 weekly / 12 monthly (setting).
- Optional offsite: client's S3-compatible bucket or vendor backup service (encrypted with client-held key).
- Weekly automated restore test into a temp DB (`nexus doctor --verify-backup`).
- **Built (P9-05):** `nexus backup now [label]` writes `backups/<YYYYMMDD-HHMMSS[-label]>/` (0700). It contains:
  - `db.dump`: `pg_dump -Fc`, checked readable with `pg_restore --list`;
  - `files.tar.gz` and `license.tar.gz`: the files and license-state volumes;
  - a copy of `.env` (0600) and `installer.json`;
  - `meta.json` with the size and SHA-256 of every file.

  Updates take one before switching (`pre-update-<version>`).

### 6.1 Built (P9-07): schedule, retention, offsite copy, restore test
- **Nightly run.** The systemd timer `nexus-backup.timer` runs `nexus backup scheduled` at `BACKUP_TIME` (default 02:00 Asia/Dhaka, random delay up to 20 min; `nexus backup schedule --time 01:30` moves it, `schedule off` stops it). `install` sets it up next to the update timer; `uninstall` removes both. One run:
  1. **Disk guard.** It needs the newest backup's size × 1.2 + 2 GB free; old backups are pruned first, and the run fails (status not ok) when there is still too little room.
  2. **Backup** labelled `scheduled`, taken online with `pg_dump` (consistent snapshot; the app keeps running). Updates and restores share one lock, so they never overlap.
  3. **Offsite copy** when a bucket is set up (below).
  4. **Retention**, here and in the bucket.
  5. **Restore test** once every 7 days, or on `--verify`.
  6. **Status file** `status/backup.json` (0644, no secrets): last run, last success, size, offsite and restore-test results. `status` and `doctor` read it; the agent sends it to the control plane.
- **Retention** (`.env`): `BACKUP_KEEP_DAILY=14`, `BACKUP_KEEP_WEEKLY=8` (ISO weeks), `BACKUP_KEEP_MONTHLY=12` count scheduled backups by their Dhaka date (the newest of each day, week and month); `BACKUP_KEEP_PRE_UPDATE=3` keeps the newest pre-update backups. Backups taken by hand (`backup now`) are kept until deleted. The newest backup is never deleted.
- **Offsite copy** to the client's own S3-compatible bucket (AWS S3, Wasabi, Backblaze B2, Cloudflare R2, or a self-hosted MinIO/RustFS). `nexus backup offsite setup --endpoint --bucket --access-key [--secret-key] [--region] [--prefix] [--virtual-host]` writes a probe object, reads it back and deletes it before saving anything, then prints the **backup key once**: the client keeps it away from the server, because the copies cannot be read without it. Settings live in `.env` (`BACKUP_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY`, `_SECRET_KEY`, `_PATH_STYLE`, `_PREFIX`, `BACKUP_ENCRYPTION_KEY`).
  - **Encryption before upload** (in-house, Node crypto): each file gets its own key, HKDF-SHA256 of the backup key with a random 16-byte salt; the content is sealed with AES-256-GCM in 64 KiB chunks whose nonce carries the chunk number and a last-chunk flag, so a reordered, cut or edited copy fails to open. The bucket only ever sees `NXBK1` files.
  - **Upload** with an in-house S3 client (Signature V4, path-style by default, multipart in ~64 MiB parts). The layout is `<prefix>/<backup id>/<file>.nxbk`, and `meta.json` is uploaded last, so a copy without it is incomplete; incomplete copies older than a day are removed.
  - **Disaster recovery** on a new server: `nexus install`, then `nexus backup offsite setup … --backup-key <key>`, `nexus backup list --offsite`, `nexus backup fetch <id>` (decrypts and checks every SHA-256), `nexus backup restore <id>`.
- **Restore test** (`backup verify`, weekly, `doctor --verify-backup`): checks the SHA-256 of every file and reads both archives; counts the tables in the dump's table of contents; restores into a scratch database `nexus_restore_test` (`--exit-on-error`) and checks the same number of tables, at least one tenant and the migration journals. The scratch database is always dropped.
- **Doctor** shows three checks: nightly backup (last success within 36 h), offsite copy (set up and the last upload ok) and restore test (within 8 days and ok). Offsite is a warning in development installs.
- **Monitoring.** The agent reads the status file (`BACKUP_STATUS_FILE`, mounted read-only) and sends `lastBackup {at, ok}` in the heartbeat (05 §4). The control plane opens `backup_failed` when it is not ok.
- **Verified** on Docker with a development install and a throwaway S3 server: scheduled run with upload, restore test (259 tables), disaster drill (local copy deleted, fetched from the bucket, restored), bucket content all encrypted, retention here and in the bucket, doctor green. Unit tests cover the encryption, AWS's Signature V4 test vectors, retention and the scheduled run.

## 7. CI/CD (GitHub Actions)
On PR: install → lint → typecheck → unit tests → API tests (Postgres service) → build → E2E (Playwright, against compose) → Semgrep → Trivy.
On tag `vX.Y.Z`: build release bundles → obfuscate/bytecode (protected steps, see 05) → build images → cosign sign → push private registry → create release in control plane (`channel=beta`) → promote to `stable` manually.
Separate secrets: registry credentials, cosign key (KMS), control plane API token. Protected branch `main`; release only from CI.

### 7.2 Built (P9-08): security scans
- **CI (`ci.yml`).** `pnpm audit --audit-level high` in the verify job. The `security` job runs Semgrep (rulesets `p/default`, `p/typescript`, `p/nodejs`, `p/secrets`, `p/javascript`; fails on ERROR) and Trivy for misconfiguration and secrets (fails on HIGH/CRITICAL). Both scanners are pulled by digest and run with telemetry off. Trivy cannot read the pnpm 12 lockfile, which is why dependencies are audited by pnpm.
- **Release (`release.yml`).** Each platform of every image (amd64 and arm64, the second under QEMU) is scanned by Trivy after it is built and **before** the multi-platform image is pushed: a fixable HIGH or CRITICAL advisory stops the release. Advisories with no fix yet (`--ignore-unfixed`) are reviewed in 09 §5.1.
- **Exceptions.** A Semgrep false positive is annotated on its line (`// nosemgrep: <rule> -- <reason>`); `.semgrepignore` holds only generated output. A Trivy exception goes in `.trivyignore` with its reason. A fix in a transitive dependency goes in `pnpm-workspace.yaml` `overrides` with the advisory id.
- **Actions** are pinned to commit SHAs; Dependabot proposes updates weekly with a 7-day cooldown.

### 7.1 Built (P9-04): release workflow and image registry
- **Release workflow** (`.github/workflows/release.yml`, on tag `vX.Y.Z`):
  1. Build the five images (`erp-api`, `erp-worker`, `erp-web`, `agent`, `pgbouncer`) with `RELEASE=1`.
  2. Push them to `vars.NEXUS_REGISTRY` as `nexus/<image>:<version>`, using the publisher token.
  3. `cosign sign --key env://COSIGN_KEY --tlog-upload=false` each **digest**. The signature is stored in the registry next to the image, and nothing is written to the public transparency log, because the images are private.
  4. `cosign verify` each digest with `deploy/release-keys/image-signing.pub`, the key the agent trusts.
  5. Write the digests to the job summary and an artifact, for the release record in the console.

  Required secrets: `REGISTRY_PUBLISHER_TOKEN`, `COSIGN_PRIVATE_KEY` (an encrypted cosign key file; decided 2026-12-10), `COSIGN_PASSWORD` and `INTEGRITY_SIGNING_KEY` (P9-02: the PEM private key that signs each image's integrity manifest; passed to `docker build` as the BuildKit secret `integrity_key`, never a build argument or layer). Create it once with `pnpm --filter @nexus/release-tools exec nexus-release integrity-key <dir>` and commit only `integrity.pub` to `deploy/release-keys/`.
- **Registry:** self-hosted CNCF Distribution v3 on the Control Plane VPS (`deploy/vendor/registry/`; decided 2026-12-10). It is read-only, behind the Control Plane's TLS proxy, and uses **token auth**: the realm is control-api's `/v1/registry/token`.
  - control-api signs short-lived (5 min) ES256 JWTs.
  - The registry checks them against `jwks.json`. `pnpm --filter @nexus/control-api registry:key -- --dir <dir>` creates the EC P-256 key once and writes the JWKS; set `REGISTRY_TOKEN_KEY_FILE` to the key. While it is unset the endpoint is off.
- **Tokens** (console → instance → *Registry access*, `cp.instance.write`): one or more pull tokens per instance. Each is shown once (only its SHA-256 is kept), labelled, records when it was last used, and can be revoked with a reason. CI's publisher tokens are issued on the Releases page (`cp.release.write`).
  - Instance tokens may **pull** `nexus/*`; publisher tokens may pull and push. Other scopes are dropped.
  - Suspended, retired or deleted instances get nothing.
  - Both the token spec (GET with Basic) and the OAuth2 password form (POST, what docker sends) are served, rate limited per IP.
  - The install puts the token in `REGISTRY_USERNAME` (`instance-<id>`) / `REGISTRY_TOKEN`.

## 8. Monitoring
- VPS: agent heartbeat summary; local log rotation (Docker json-file max-size); optional Uptime Kuma.
- SaaS / control plane: Prometheus metrics (`/metrics` internal), Grafana, Loki, alerting to Slack/Email.
- Error tracking: Sentry self-hosted or GlitchTip (scrub PII).

## 9. Performance tuning defaults
Postgres: `shared_buffers=25% RAM`, `effective_cache_size=60%`, `work_mem=16MB`, `max_connections=100` + PgBouncer (transaction mode) if > 150 users. Node: cluster via multiple api replicas behind proxy (2 by default on 4+ vCPU).

### 9.1 Built (P9-09): settings
`nexus install` writes these keys to `.env` from the server's memory and CPUs (`apps/installer/src/tuning.ts`). Change a value in `.env` and run `docker compose up -d` to apply it.

| Key | Default written | Meaning |
|---|---|---|
| `PG_SHARED_BUFFERS` | 25 % of RAM, at most 8 GB | PostgreSQL cache |
| `PG_EFFECTIVE_CACHE_SIZE` | 60 % of RAM | Planner's view of the OS cache |
| `PG_WORK_MEM` | 16MB | Memory per sort or hash |
| `PG_MAINTENANCE_WORK_MEM` | 5 % of RAM, 64 MB to 1 GB | Index builds, vacuum |
| `PG_MAX_CONNECTIONS` | 100 | |
| `PG_SHM_SIZE` | 10 % of RAM, 256 MB to 2 GB | Shared memory of the container (parallel queries) |
| `API_REPLICAS` | 2 with 4 or more CPUs, else 1 | API processes; Caddy balances by least connections |
| `DATABASE_POOL_MAX` | 20 (worker: 10) | Database connections per API or worker process |
| `DB_HOST` / `DB_PORT` | `postgres:5432`, or `pgbouncer:6432` with `--pgbouncer` | Where the app connects |

The compose file also sets `random_page_cost=1.1`, `effective_io_concurrency=200` (SSD) and `max_wal_size=2GB`.

**PgBouncer** (`--pgbouncer`, or `COMPOSE_PROFILES=pgbouncer` with `DB_HOST=pgbouncer` and `DB_PORT=6432`) pools the app's connections in transaction mode: `PGBOUNCER_POOL_SIZE` (40) server connections serve up to `PGBOUNCER_MAX_CLIENT_CONN` (1000) app connections. This is safe for Nexus because the tenant setting is transaction-local (`set_config(..., true)`), the app uses no session state and no LISTEN/NOTIFY, and migrations, backups and restores connect to PostgreSQL directly. Use it with more than 150 users or more than two API replicas.

### 9.2 Built (P9-09): what made the NFRs pass
The first measurement (§9.3) failed every target: list p95 14.5 s, save p95 17 s, report p95 40 s. The fixes:
- **Daily ledger totals** (`acc_ledger_daily`, accounting migration 0004). Trial balance, P&L, balance sheet, budget vs actual and a general ledger's opening balance summed every ledger entry up to the report date: 1.4 s and three CPU cores per run on 10M entries. They now read one row per book, account, cost centre and day, kept by a statement-level insert trigger on the immutable ledger. Trial balance went from 2.05 s to 0.10 s for one user.
- **Bounded list counts.** A list counted every matching row (`count(*)`, 150 ms on 2.5M vouchers, on every page). It now counts at most the requested page plus 10,000 rows. Beyond that the API returns `meta.totalCapped: true`, and the grid shows "10,050+ records" and keeps Next enabled.
- **Sorts in index order.** `desc nulls last` on a never-empty column made PostgreSQL sort the whole table. Required columns now sort in index order. The voucher list by date went from 0.5 s to 0.1 s.
- **Search indexes.** `?q=` is `ILIKE '%text%'`, which no btree serves. Trigram GIN indexes (`pg_trgm`) now cover parties (code, name, Bangla name, phone), units (code, view note) and vouchers (number, narration). Under row-level security PostgreSQL ignored these indexes, because `ILIKE` is not marked LEAKPROOF. Every migration run now marks it so (06 §5, 09 §4). Voucher search went from 2 s to 8–130 ms.

Add a trigram index in a module migration for any new entity expected to hold more than about 50k rows.

### 9.3 Built (P9-09): performance test
The demo dataset and k6 script are in `tools/perf`; its README gives the steps.
- **Dataset:** 100k units in 200 projects, 100k parties, and 2.5M posted vouchers with 10M ledger entries and 10M voucher lines, over 3.5 years. It also has a chart of accounts, four fiscal years, and 300 users, each with a ready session.
- **Load:** 300 virtual users ramp up over 1 minute, then hold for 5 minutes. Each one opens lists (page 1, project filter, status filter with a sort, deep pages, search, lookups), opens records, creates and edits parties, and runs ledger reports, with 1–4 s of think time between actions.
- **Machine:** Docker Desktop on a Windows PC. The containers were capped at 4 CPUs in total, as on a 4-vCPU server: PostgreSQL 2, each of 2 API replicas 0.75, Caddy and the worker 0.25 each. In the PgBouncer run, PgBouncer got 0.25 of that: Caddy 0.15, worker 0.1. Valkey and the web app, idle in this test, were not capped. PostgreSQL ran with the settings for an 8 GB server.

| Run | list p95 | open p95 | save p95 | report p95 | errors | requests/s |
|---|---|---|---|---|---|---|
| Before the fixes (no CPU cap) | 14.48 s | 10.34 s | 17.18 s | 39.58 s | 0.18 % | 28 |
| After, 4 CPUs | 249 ms | 174 ms | 249 ms | 445 ms | 0.01 % | 109 |
| After, 4 CPUs, through PgBouncer | 260 ms | 184 ms | 288 ms | 456 ms | 0.01 % | 109 |

The errors were 3 of about 41,600 requests per run. Through PgBouncer, PostgreSQL served all app traffic with 40 connections. Targets (01 §7): list < 1 s, save < 500 ms. No synchronous report exceeds 5 s, so none had to move to the async report jobs. The slowest steps were general ledger p95 556 ms (a month of one account, with each voucher's other side) and voucher search p95 427 ms.
