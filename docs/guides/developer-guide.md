# Developer guide

For developers on our team: how to set up the monorepo, run every app locally, know every setting and account, test, and build a release. How we deliver to a client is in [owner-guide.md](owner-guide.md). The architecture and rules are in `AGENTS.md` and docs 00–14; this guide only points to them.

**Contents:** 1 What runs where · 2 First-time setup · 3 Daily work · 4 Accounts and passwords · 5 `.env` reference · 6 Keys and signing · 7 Tests and quality gates · 8 Releases · 9 Testing a client install locally · 10 Troubleshooting · 11 Where to read more

---

## 1. What runs where

There are two products in one repository (`AGENTS.md §1`):

| Product | Apps | Who uses it |
|---|---|---|
| **Control Plane** (ours, one installation) | `control-api` (Express, :4100) + `control-web` (Next.js, :3001, the *owner panel* and Studio) | Our staff: owner, admins, consultants, support, finance |
| **ERP Runtime** (one per client) | `erp-api` (:4000), `erp-web` (:3000), `erp-worker` (jobs, PDFs, e-mail/SMS), `agent` (licence, updates, backups) | The client's staff |

`installer` builds the `nexus` server tool, which installs and runs the runtime on a client's server.

Local backing services (`compose.yaml`, Docker project `nexus-dev`; every port is bound to 127.0.0.1):

| Service | Port | Purpose |
|---|---|---|
| PostgreSQL 16 | 5432 | Databases `nexus` (runtime) and `nexus_control` (control plane); app roles `nexus_app` / `nexus_api` |
| Valkey 8.1 | 6379 | Queues (BullMQ), rate limits, sessions |
| Mailpit | 1025 SMTP, **8025 web UI** | Catches every e-mail sent locally (password-reset codes and so on) |
| RustFS (S3) | 9000 S3, 9001 console | S3-compatible file storage; bucket `nexus-files` |
| ClamAV (optional) | 3310 | Virus scanning of uploads: `docker compose --profile antivirus up -d clamav` |

## 2. First-time setup

### 2.1 Install the tools

| Tool | Version |
|---|---|
| Node.js | 24 LTS (24.23.0) |
| pnpm | 12.25.1 (`corepack enable`, or `npm i -g pnpm@12.25.1`) |
| Docker | Docker Desktop (Windows/macOS) or Docker Engine + Compose v2 (Linux) |
| Git | any recent version |

Exact pins are in `docs/11-CODING-STANDARDS.md §7`.

### 2.2 Set up the runtime (client ERP)

Run these from the repository root:

```bash
cp .env.example .env                       # local settings; never commit .env
pnpm install
pnpm dev:up                                # Postgres, Valkey, Mailpit, RustFS; waits until healthy
pnpm build                                 # once: the db and seed commands run the built code
pnpm --filter @nexus/erp-api db:migrate    # create the schema (owner role)
pnpm --filter @nexus/erp-api db:seed       # first tenant, company and super admin (safe to re-run)
```

### 2.3 Set up the control plane (owner panel)

```bash
pnpm --filter @nexus/control-api db:migrate
pnpm --filter @nexus/control-api vendor:create-owner -- --name "Your Name" --email you@example.com
pnpm --filter @nexus/control-api signing:new-key -- --purpose license
pnpm --filter @nexus/control-api signing:new-key -- --purpose package
pnpm --filter @nexus/control-api signing:new-key -- --purpose release
pnpm --filter @nexus/control-api registry:key -- --dir ./data/registry   # only to test registry tokens
```

- `vendor:create-owner` prints a **one-time temporary password**. The first sign-in at http://localhost:3001/login asks you to set up MFA (any authenticator app) and then to choose a new password. Save the recovery codes it shows.
- The signing keys go into `CP_SIGNING_DIR` (default `./data/signing`, ignored by git). Without a `license` key you cannot issue licences; without a `package` key Studio cannot publish.

### 2.4 Start the apps

```bash
pnpm dev                                   # every app in watch mode (Turborepo)
```

Or start only what you need, each in its own terminal:

```bash
pnpm --filter @nexus/erp-api dev           # http://localhost:4000
pnpm --filter @nexus/erp-web dev           # http://localhost:3000  (proxies /api to erp-api)
pnpm --filter @nexus/erp-worker dev        # jobs: PDFs, e-mail, SMS, imports
pnpm --filter @nexus/control-api dev       # http://localhost:4100
pnpm --filter @nexus/control-web dev       # http://localhost:3001  (proxies /cp to control-api)
```

Then:

| Open | Sign in as |
|---|---|
| http://localhost:3000 (client ERP) | `admin` with `SEED_ADMIN_PASSWORD` from your `.env`; you must change it at first sign-in |
| http://localhost:3001 (owner panel) | The owner from §2.3 |
| http://localhost:8025 | Mailpit, no sign-in |
| http://localhost:9001 | RustFS console, `S3_ACCESS_KEY` / `S3_SECRET_KEY` from `.env` |

Without a licence file, the runtime starts in **dev mode** with every module on. This only happens outside production.

### 2.5 Optional: demo data

This fills the running local ERP with realistic data, all of it created through the API:
- nine users, one per persona;
- HR records, three projects with priced units, payment plans and bookings;
- receipts, including one cheque pending and one bounced;
- a transfer, a handover, a cancellation waiting for approval;
- CRM leads, agent commissions and construction progress.

```bash
SEED_DEMO_ADMIN_PASSWORD='<the admin password you set>' SEED_DEMO_PASSWORD='<password for every demo user>' pnpm seed:demo
```

Demo users (all `<username>@demo.local`): `director`, `sales.manager`, `rahim.sales`, `nusrat.sales`, `cashier`, `accountant`, `crm`, `hr.manager`, `engineer`. It is safe to run again. **Never run it against a client's server.**

### 2.6 Alternative: everything in Docker, no Node on the host

```bash
cp deploy/runtime/.env.example deploy/runtime/.env      # fill in the passwords
docker compose -f deploy/runtime/compose.yaml -f deploy/runtime/compose.build.yaml up -d --build
```

Open http://localhost:8080 and sign in as `admin`. This builds the same images a client gets, without a licence (dev mode).

## 3. Daily work

| Command | What it does |
|---|---|
| `pnpm dev:up` / `dev:down` | Start or stop the backing services (data is kept) |
| `pnpm dev:reset` | Stop **and delete all local data**. Needed after changing `POSTGRES_*` / `APP_DB_PASSWORD` |
| `pnpm dev:ps` / `dev:logs` | Status / follow the logs |
| `pnpm build` | Build everything (cached by Turborepo) |
| `pnpm start` | Build if needed, then run the built apps (erp-api, erp-web, erp-worker, control-api, control-web; not the licence agent). No reload: rebuild after a change. Keep `NODE_ENV` unset in `.env` locally, or the APIs behave like a client server (licence required, development secret refused) |
| `pnpm --filter @nexus/erp-api db:migrate` | Apply new runtime migrations after a pull |
| `pnpm --filter @nexus/control-api db:migrate` | Apply new control-plane migrations after a pull |
| `pnpm --filter @nexus/erp-api meta:apply` | Re-apply module metadata to the local database |
| `pnpm storybook` | Shared UI components and icons, http://localhost:6006 |
| `pnpm --filter @nexus/icons icons:build` | Regenerate icon components after adding an SVG |

How a task is done (contracts → migration → service → route → UI → tests → docs) is in `AGENTS.md §5`. Commits use Conventional Commits, e.g. `feat(real-estate): …`.

## 4. Accounts and passwords

There are **no shared real passwords in the repository**. Every account is created by a command, and the person who runs it chooses or receives the password.

| Account | Where | How it is created | Notes |
|---|---|---|---|
| Runtime super admin (`admin`) | Client ERP | `db:seed` locally; `nexus install` on a server | Starts with `SEED_ADMIN_PASSWORD` (local) or a generated password (server). It must be changed at first sign-in |
| Demo persona users | Client ERP, local only | `pnpm seed:demo` | Password = `SEED_DEMO_PASSWORD` |
| Vendor owner | Owner panel | `vendor:create-owner` | Temporary password, then MFA and a new password. Run it once per person (each gets the Owner role) |
| Other vendor staff (Admin, Consultant, Support, Finance) | Owner panel | **Not available yet**: the roles exist, but there is no screen or command to create such users | See the owner guide §2.1 |
| Postgres owner `nexus` | Local DB | `compose.yaml` from `POSTGRES_USER` / `POSTGRES_PASSWORD` | Used only for migrations (`MIGRATION_DATABASE_URL`) |
| Postgres `nexus_api` / `nexus_app` | Local DB | Init scripts, password `APP_DB_PASSWORD` | The apps connect as `nexus_api`, which is restricted by row-level security |
| Valkey | Local | `VALKEY_PASSWORD` | |
| RustFS | Local | `S3_ACCESS_KEY` / `S3_SECRET_KEY` | |
| Registry pull token | Client server | Owner panel ▸ instance ▸ Registry access | Shown once. Goes into `nexus install --registry-user/--registry-token` |
| Registry publisher token | GitHub Actions | Owner panel ▸ Releases | Shown once. Stored as the CI secret `REGISTRY_PUBLISHER_TOKEN` |

Rules:
- Keep personal or demo passwords in a file whose name ends in `.local.md` (for example `DEMO-CREDENTIALS.local.md`). Git ignores these files; never paste their contents into issues, chats or docs.
- A forgotten runtime password: the admin resets it in the ERP (Users), or the user asks for a reset code by e-mail (Mailpit locally).
- A lost vendor MFA device: sign in with a recovery code, then set up MFA again under Security. There is no reset tool yet if the recovery codes are lost too; a developer must clear the user's MFA in the `nexus_control` database.

## 5. `.env` reference

`.env.example` documents every variable, and **every value in it is for development only**. Copy it to `.env` and change what you need. Production values are created by `nexus install` (client servers) or set by us on the control-plane server; see the owner guide §8.

### 5.1 Backing services (read by `compose.yaml`)

| Variable | Meaning |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT` | Database owner and port. Applied only when the data volume is first created |
| `APP_DB_PASSWORD` | Password of the app roles `nexus_api` / `nexus_app` |
| `VALKEY_PASSWORD`, `VALKEY_PORT` | Valkey |
| `MAILPIT_*` | Mailpit ports |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_*_PORT` | RustFS credentials and bucket |

### 5.2 Database URLs

| Variable | Used by | Meaning |
|---|---|---|
| `DATABASE_URL` | erp-api, erp-worker | Runtime DB as `nexus_api` (row-level security on) |
| `MIGRATION_DATABASE_URL` | `db:migrate`, `db:seed` | Runtime DB as the owner |
| `CONTROL_DATABASE_URL` | control-api | Control-plane DB `nexus_control` |
| `CONTROL_MIGRATION_DATABASE_URL` | control-api `db:migrate` | Control-plane DB as the owner |

### 5.3 Control plane (control-api)

| Variable | Meaning |
|---|---|
| `CONTROL_API_PORT` | Default 4100 |
| `CONTROL_API_URL` | Where control-web proxies `/cp/*` |
| `CP_AUTH_SECRET_KEY` | Encrypts MFA secrets. The example value only works in development; **production refuses to start with it**. Generate one with the command below |
| `CP_IDLE_TIMEOUT_MIN`, `CP_ABSOLUTE_TIMEOUT_H` | Session idle and absolute timeouts |
| `CP_MAX_FAILED`, `CP_LOCK_MIN` | Account lock after N failed sign-ins, for M minutes |
| `CP_LOGIN_RATE_PER_MIN` | Sign-in attempts per IP per minute |
| `CP_MFA_ISSUER` | Name shown in the authenticator app |
| `CP_IP_ALLOWLIST` | Optional comma-separated CIDRs allowed to use the panel (recommended in production) |
| `CP_SIGNING_DIR` | Folder of licence / package / release signing keys |
| `REGISTRY_TOKEN_KEY_FILE` | Private key that signs registry tokens. While empty, the registry token endpoint is off |
| `REGISTRY_TOKEN_ISSUER`, `REGISTRY_SERVICE`, `REGISTRY_NAMESPACE` | Must match `deploy/vendor/registry/config.yml` |

Generate a secret key (also for `AUTH_SECRET_KEY`):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

### 5.4 Licensing and agent (erp-api, erp-worker, agent)

| Variable | Meaning |
|---|---|
| `LICENSE_STATE_DIR` | Folder with `license.jws`, `heartbeat.jws`, `install-id`. With no licence there, the runtime is in dev mode (not in production) |
| `PRIMARY_DOMAIN` | The instance's domain; part of the licence fingerprint |
| `LICENSE_PUBLIC_KEYS_FILE` | **Development only.** Licence verification keys, e.g. saved from `GET /cp/v1/signing/keys`. Releases have them built in |
| `INTEGRITY_PUBLIC_KEYS_FILE` | **Development only.** Integrity manifest key |
| `CONTROL_PLANE_URL` | Where the agent sends heartbeats and fetches packages and feedback |
| `AGENT_HEARTBEAT_INTERVAL_MIN` | Override for testing; leave empty normally |
| `AGENT_PACKAGE_POLL_MIN` | How often the agent checks for a new config package (default 60) |
| `REGISTRY_USERNAME`, `REGISTRY_TOKEN` | This install's registry pull token |
| `IMAGE_SIGNING_PUBLIC_KEYS_FILE` | **Development only.** cosign public key for `agent verify-image` |

### 5.5 Runtime API (erp-api)

| Variable | Meaning |
|---|---|
| `ERP_API_PORT`, `ERP_API_URL` | Port 4000; where erp-web proxies `/api/*` |
| `ERP_TENANT_CODE` | The tenant this server serves (`demo` locally) |
| `AUTH_SECRET_KEY` | Encrypts MFA secrets and sealed provider secrets (SMTP/SMS passwords). Never change it on a live system without re-sealing |
| `AUTH_IDLE_TIMEOUT_MIN`, `AUTH_ABSOLUTE_TIMEOUT_H` | Session timeouts |
| `AUTH_MAX_FAILED`, `AUTH_LOCK_MIN`, `AUTH_LOGIN_RATE_PER_MIN` | Sign-in lockout and rate limit |
| `API_RATE_PER_MIN` | General API rate limit per user |
| `AUTH_RESET_CODE_TTL_MIN` | Password-reset code lifetime |
| `AUTH_MFA_ISSUER` | Name in the authenticator app |
| `AUTH_VIEW_AS_MIN` | How long an admin's "view as user" lasts |
| `COOKIE_SECURE` | `true` behind HTTPS (production); `false` for http://localhost |
| `TRUST_PROXY` | Set when behind a reverse proxy (Caddy on servers) so client IPs are right |
| `LOG_LEVEL` | `info` normally; `debug` to investigate |

### 5.6 Queue, files and worker

| Variable | Meaning |
|---|---|
| `VALKEY_URL` | `redis://` URL with the password |
| `FILES_DIR` | Local file storage folder |
| `FILES_MAX_MB` | Upload size limit |
| `FILES_REQUIRE_SCAN`, `CLAMAV_HOST`, `CLAMAV_PORT` | Virus scanning of uploads |
| `WORKER_CONCURRENCY` | Jobs in parallel |
| `WORKER_RELAY_INTERVAL_MS` | How often domain events are relayed from the outbox |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | S3 storage (RustFS locally) |

### 5.7 Mail

`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` are only a **fallback**. Each client sets up their own SMTP and SMS gateway in the ERP (Admin ▸ Integrations), stored encrypted. Locally these point at Mailpit.

### 5.8 First-run seed

`SEED_TENANT_CODE`/`NAME`, `SEED_COMPANY_CODE`/`NAME`, `SEED_ADMIN_USERNAME`/`EMAIL`/`FULL_NAME`/`PASSWORD` are read by `db:seed` once. Changing them later does nothing to an existing database.

### 5.9 Client server `.env` (`deploy/runtime/.env`)

`nexus install` writes this file on a client server, with random passwords, so nobody types them. You only edit it by hand for the Docker-only setup (§2.6). Its keys:

| Group | Keys |
|---|---|
| Install | `NEXUS_ENV`, `NEXUS_VERSION`, `SITE_ADDRESS`, `HTTP_PORT`, `HTTPS_PORT`, `PRIMARY_DOMAIN`, `COOKIE_SECURE`, `CONTROL_PLANE_URL` |
| Secrets | `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `VALKEY_PASSWORD`, `AUTH_SECRET_KEY` |
| First run | `SEED_*` |
| Mail fallback | `SMTP_*`, `MAIL_FROM` |
| Tuning (computed from the server's size) | `PG_SHARED_BUFFERS`, `PG_EFFECTIVE_CACHE_SIZE`, `PG_WORK_MEM`, `PG_MAINTENANCE_WORK_MEM`, `PG_MAX_CONNECTIONS`, `PG_SHM_SIZE`, `API_REPLICAS`, `DATABASE_POOL_MAX` |
| PgBouncer (`--pgbouncer`) | `DB_HOST`, `DB_PORT`, `PGBOUNCER_POOL_SIZE`, `PGBOUNCER_MAX_CLIENT_CONN` |

## 6. Keys and signing

| Key | Created with | Kept where | Public part |
|---|---|---|---|
| Licence signing | `signing:new-key -- --purpose license` | `CP_SIGNING_DIR` on the control-plane server | Built into releases (`deploy/release-keys/license-keys.json`) |
| Package signing (Studio publish) | `--purpose package` | same | same file |
| Release signing | `--purpose release` | same | same file |
| Registry token key | `registry:key -- --dir <dir>` | Control-plane server, `REGISTRY_TOKEN_KEY_FILE` | `jwks.json`, mounted into the registry |
| Image signing (cosign) | `cosign generate-key-pair` | GitHub secret `COSIGN_PRIVATE_KEY` + `COSIGN_PASSWORD` | `deploy/release-keys/image-signing.pub` |
| Integrity manifests | `pnpm --filter @nexus/release-tools exec nexus-release integrity-key <dir>` | GitHub secret `INTEGRITY_SIGNING_KEY` | `deploy/release-keys/integrity.pub` |

- **Only public keys are committed** (`deploy/release-keys/`).
- A lost private signing key means new keys and a new release for every client. Back the keys up offline: two copies, encrypted, held by the owner.
- `GET /cp/v1/signing/keys` (owner panel, `cp.license.read`) returns the public keys in the format `license-keys.json` expects.

## 7. Tests and quality gates

Before every commit:

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test
```

| Kind | Command | Notes |
|---|---|---|
| Unit + API | `pnpm test` | Vitest and Supertest. Database tests use the dev Postgres |
| E2E, client ERP | `pnpm test:e2e` | Builds erp-web, runs Playwright on port 3100 (desktop, tablet, phone; EN/BN; light/dark; accessibility). Once: `pnpm --filter @nexus/erp-web exec playwright install chromium` |
| E2E, owner panel | `pnpm --filter @nexus/control-web test:e2e` | Port 3200 |
| UI components | `pnpm --filter @nexus/ui test:e2e` | Every story in EN/BN, light/dark |
| Performance | `tools/perf` (k6) | See `docs/10 §9.3` |

Screens must pass the checklists in `docs/14-UI-UX-GUIDELINES.md §12–13`. New erp-web pages must be added to the UX sweep. Do not run Prettier on `docs/` or `apps/erp-web/content`.

## 8. Releases

1. Make sure `main` is green and `deploy/release-keys/` holds every public key. A release build (`RELEASE=1`) fails if any is missing.
2. Update the release notes (`apps/erp-web/content/whats-new`, EN and BN). Users see them in *What's new* after the update.
3. Tag it: `git tag v1.4.0 && git push origin v1.4.0`.
4. GitHub Actions (`.github/workflows/release.yml`) then:
   - builds the five images (`erp-api`, `erp-worker`, `erp-web`, `agent`, `pgbouncer`) for x64 and arm64;
   - pushes them to our registry;
   - signs them with cosign and verifies the signatures;
   - scans them with Trivy;
   - writes the image digests to the job summary.
5. In the owner panel ▸ Releases: register the release with those digests, then **publish** it. Client servers pick it up at their next nightly update (03:30 Dhaka), or right away with `nexus update`. A bad release can be **yanked**.

GitHub secrets needed: `REGISTRY_PUBLISHER_TOKEN`, `COSIGN_PRIVATE_KEY`, `COSIGN_PASSWORD`, `INTEGRITY_SIGNING_KEY`. The variable `NEXUS_REGISTRY` names the registry host.

## 9. Testing a client install locally

```bash
pnpm --filter @nexus/installer build
sudo node apps/installer/dist/cli.js install --dev --images-tag <tag>   # http only, no licence, locally built images
```

The release build packs the same tool into the single `nexus` binary.

Use a disposable Linux VM (or WSL) rather than your workstation; the tool installs Docker and systemd timers. The server tool itself is described in the owner guide §7.

## 10. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Owner panel: "Invalid e-mail or password" on a fresh database | No vendor user exists yet. Run `vendor:create-owner` (§2.3) |
| Owner panel stuck at "enrol" after sign-in | Expected on first sign-in: set up MFA, then change the password |
| `403 Invalid CSRF token` when calling an API with curl | GET `/cp/v1/auth/csrf` (or `/api/v1/auth/csrf`) first, then send the cookie's value in the `X-CSRF-Token` header |
| Database password changes ignored | Postgres reads them only on first volume creation: `pnpm dev:reset` (deletes local data) |
| `db:migrate` / `db:seed` "cannot find module" | Run `pnpm build` first |
| `/readyz` reports `valkey: down` | `pnpm dev:up`; check `VALKEY_URL` has the password |
| Cannot issue a licence | No licence signing key: `signing:new-key -- --purpose license` |
| Studio publish fails | No package signing key: `--purpose package` |
| E-mails not arriving locally | Look in Mailpit, http://localhost:8025 |
| Uploads rejected with "scan required" | Start ClamAV (§1) or set `FILES_REQUIRE_SCAN=false` locally |
| Runtime says "licence missing" in production mode | Expected without a licence; locally leave `NODE_ENV` unset (dev mode) |
| Port 3000/3001/4000/4100 already in use | Another `pnpm dev` is still running; stop it first |

Health endpoints: erp-api `/healthz`, `/readyz`; control-api `/healthz`, `/readyz` (database and Valkey).

## 11. Where to read more

| Topic | Doc |
|---|---|
| Rules for every change | `AGENTS.md` |
| Architecture | `docs/01`, `docs/02` |
| Metadata, Studio, packages | `docs/03` |
| Control plane, features, licensing | `docs/04`, `docs/05` |
| Database | `docs/06` |
| API | `docs/07` |
| Modules | `docs/08` |
| Security, permissions | `docs/09` |
| Deployment, backups, updates | `docs/10` |
| Coding standards | `docs/11` |
| Build plan and decisions | `docs/12` |
| UI/UX | `docs/14` |
| Delivering to a client | [owner-guide.md](owner-guide.md), [implementation-playbook.md](implementation-playbook.md) |
