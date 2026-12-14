# Owner guide

For the business owner and our vendor staff: how to run the owner panel (Control Plane), sell and deliver Nexus ERP to a client, keep clients running, and look after accounts and keys. How to set up a development machine is in [developer-guide.md](developer-guide.md). The detailed project steps with a client (training, UAT, go-live) are in [implementation-playbook.md](implementation-playbook.md).

**Contents:** 1 The big picture · 2 Your account and your team · 3 Owner panel, page by page · 4 Delivering to a new client · 5 Changes after go-live · 6 Releasing a new version · 7 The client's server · 8 Running the control plane in production · 9 Accounts, secrets and keys · 10 Daily, weekly and monthly checklist · 11 Problems and what to do

---

## 1. The big picture

```
 Our side (one installation)                         Each client (their server or our cloud)
 ┌──────────────────────────────────┐                ┌──────────────────────────────────────┐
 │ Owner panel  (control-web)       │                │ ERP web + API + worker               │
 │ Control API  (licences, Studio,  │◄── heartbeat ──│ agent  (licence, packages, updates,  │
 │   releases, monitoring, support) │── licence, ───►│         backups, feedback)           │
 │ Image registry (signed images)   │   packages,    │ Postgres, Valkey, Caddy (HTTPS)      │
 └──────────────────────────────────┘   updates      └──────────────────────────────────────┘
```

- **Clients never customise the software.** Our consultants change it in **Studio** and publish a *signed config package*. The client's server applies it automatically.
- **A subscription decides what the client gets:** modules, features, user limits and price. It becomes a **signed licence**. Remove a feature, and its screens, menus, reports and permissions disappear for that client.
- **The client's server reports in** every few hours with a *heartbeat*: version, users, disk, backups. If a licence is copied, misused or revoked, the owner panel raises an alert. When a licence is revoked, the ERP turns read-only; data is never deleted.
- **Updates are pulled by the client's server** from our registry every night, after a backup. If something fails, it rolls back automatically.

## 2. Your account and your team

### 2.1 Vendor accounts

- **The first owner** is created by a developer with `vendor:create-owner` (developer guide §2.3). You receive a temporary password.
- **First sign-in:** open the owner panel, sign in with the temporary password, scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password …), and enter the 6-digit code. Then choose your own password.
- **Save the recovery codes** shown during MFA setup somewhere safe and offline. They are the only way back in if you lose your phone.
- **MFA cannot be turned off** for vendor accounts.
- After several wrong passwords the account locks for a while.
- Changing your password (Security page) signs out your other devices.

**Team members:** the panel has five roles, listed below. Today only **Owner** accounts can be created, by a developer with `vendor:create-owner`, one per person. A screen for adding Admin, Consultant, Support and Finance users is not built yet. Until it is, give Owner accounts only to people who need full access.

| Role | Can do |
|---|---|
| **Owner** | Everything, including managing vendor users |
| **Admin** | Everything except managing vendor users |
| **Consultant** | See clients and instances; use Studio (configure and publish) |
| **Support** | See clients, instances, licences and monitoring; handle the support inbox; see releases |
| **Finance** | Subscriptions and prices; see licences and the audit log |

Every action in the panel is written to an audit log with who did it and when.

## 3. Owner panel, page by page

The owner panel is `https://<your control domain>`; locally it is http://localhost:3001. The menu shows only what your role allows.

### Overview (`/`)
Your starting page: a welcome and links to the areas your role can open.

### Clients (`/clients`)
The list of client companies. Click **New client** to add one: code, name and legal name, contact person, phone and e-mail, address, TIN, BIN, trade licence, contract start and end, sales owner, notes and status. A client can have several instances and subscriptions.

### Client detail (`/clients/<id>`)
- **Details:** edit the company information and status.
- **Instances:** each installation of the ERP for this client.
  - **Hosting:** *Client's server (VPS)* or *Our cloud (SaaS)*.
  - **Environment:** *Production*, *Staging* or *Training*.
  - **Domain:** optional; it is filled in when the licence is activated.
  - Add the production instance first.
- **Subscriptions:** what the client pays for. Click **New subscription**.

### Subscription (`/clients/<id>/subscriptions/new` and `/<subscriptionId>`)
1. **Start from a preset:** the edition (Starter / Standard / Enterprise) or a starter template (*Apartment Developer*, *Plot Developer*, *Rental Manager*, *Group Housing Developer*).
2. **Tick features** in the feature tree. Anything a choice depends on is added for you.
3. **Set limits:** users, companies, branches.
4. **Set the period and price:** start and end dates, plan, amount, for example 15000.00.
5. **Save.** An active subscription is what a licence is issued from.

### Instance (`/instances/<id>`)
- **Overview:** hosting, environment, domain, runtime version, fingerprint, last heartbeat.
- **Licences:**

  | Action | What it does |
  |---|---|
  | **Issue** | Signs a licence from the active subscription. Optional expiry; by default the subscription's end date. Shows the **activation key once**; copy it for the installer |
  | **Renew** | Extends the licence; the server receives it with its next heartbeat |
  | **Allow re-activation** | Lets the licence be activated once from a new server, for example after the client moves to new hardware. Without this, activation on a second server raises an alert |
  | **Revoke** | Needs a reason. The ERP turns read-only after its next heartbeat. Data is never deleted |

- **Registry access:** pull tokens that let this server download our signed images.
  - **Create token:** name it after the server. It is shown **once**.
  - **Revoke** stops downloads immediately; the server then needs a new token to update.
- **Activity:** heartbeats, updates (versions and results), alerts and activations, user counts.
- **Open Studio** for this instance.

### Studio (`/instances/<id>/studio`)
Where consultants configure a client's ERP without code. Nothing reaches the client until it is published.

| Area | What you configure |
|---|---|
| Templates | Apply a starter template (*Apartment Developer BD*, *Plot Developer BD*): BD policies, field defaults, seven role templates |
| Objects and fields | Add custom fields and custom objects; hide or reorder fields |
| Forms | Layout of tabs and sections; what is visible or required, and when |
| Views and menus | List columns and filters, kanban boards, menu items |
| Rules and actions | Validation rules, buttons and what they do |
| Automations | "When X happens, do Y": SMS or e-mail reminders, field updates, scheduled jobs |
| Number series | Document numbering, e.g. `MR-2026-00001` |
| Print templates | Money receipt, allotment letter, invoice layouts (HTML), with preview |
| Reports and dashboards | Reports, charts and management dashboards |
| Roles | Role templates with their permissions. Studio refuses unknown permissions |
| Settings | Client settings such as the late-fee policy. *Vendor-locked* settings cannot be changed by the client |
| Translations | English and Bangla labels |
| **Diff & publish** | Shows every change against the client's current configuration. Write release notes, then **publish** |

After publishing, the client's agent picks the package up within about an hour and the status turns **applied**. If it is **rejected**, the reason is shown; fix it in Studio and publish again.

### Catalog (`/catalog`)
The modules and features of the current release, with monthly prices. A **withdrawn** item cannot be added to new subscriptions; existing clients keep it.

### Monitoring (`/monitoring`)
Every instance on one page: heartbeat, version (and how far behind it is), users, disk space, last backup, open alerts. The alert rules run every 10 minutes; **Run rules now** runs them immediately.

### Alerts (`/alerts`)
Licence and health alerts. Resolve an alert once it has been handled.

| Alert | Meaning, and what to do |
|---|---|
| Same licence on two servers / used from another server | Possible copying. Call the client. If it was a legitimate move, use *Allow re-activation*; otherwise revoke |
| Revoked licence still in use | The server has not taken the revocation yet; check it |
| Heartbeat with a bad signature / sent twice | Possible tampering; escalate to the developers |
| More users than licensed | Sell more users, or ask the client to deactivate some |
| Modified program files or config package | Integrity check failed; escalate immediately |
| Update failed and was rolled back | The client is still running the old version. Get the support bundle (§7) |
| No heartbeat for 48 hours / 7 days | The server is off or offline. Contact the client |
| More than 2 versions behind | Automatic updates are probably off; schedule an update |
| Disk almost full | Ask the client to free space or enlarge the disk |
| Backup failed | Check the backup settings on the server (§7) |

### Releases (`/releases`)
Runtime versions.
- **Register:** version, channel (*Stable* or *Beta*), changelog, and image digests (one per line, `erp-api = sha256:…`).
- **Publish:** offer the release to clients. **Yank:** stop offering it; servers already on it keep running.
- **Publisher tokens:** for the build pipeline only. Store them only in the CI secrets.

### Support (`/support`)
**User feedback** that client users sent from their account menu (*Send feedback*): problems, ideas and questions, sometimes with a screenshot. It arrives when the client's agent next checks in. Mark an item **read**, then **done** when handled.

### Security (`/security`)
Your MFA status, recovery codes and password.

## 4. Delivering to a new client

The full project plan (scoping workshop, data migration, training, UAT, go-live, hypercare) is in [implementation-playbook.md](implementation-playbook.md). The technical delivery steps are:

### Step 1. Agree the scope and the price
- Choose the edition or starter template.
- Agree the number of users, companies and branches, and the hosting: their server, or our cloud.

### Step 2. Prepare the server (client's VPS)

| Item | Requirement |
|---|---|
| OS | Ubuntu 22.04 or 24.04 LTS, x64 or arm64 |
| Size | 4 vCPU, 8 GB RAM, 100 GB SSD (up to about 100 users) |
| Network | Ports 80 and 443 open; a public IP |
| Domain | A DNS **A record**, e.g. `erp.clientcompany.com` → the server's IP, set **before** installing (needed for the HTTPS certificate) |
| No-cost option | Oracle Cloud Always Free (arm64), see `docs/10 §2.1` |

### Step 3. Set it up in the owner panel
1. **Clients ▸ New client:** enter the company.
2. **Client ▸ New instance:** Production, hosting *Client's server*, domain.
3. **Client ▸ New subscription:** preset, features, limits, period, price. Save it as active.
4. **Instance ▸ Licences ▸ Issue:** copy the **activation key**. It is shown once.
5. **Instance ▸ Registry access ▸ Create token:** copy the **user name** (`instance-<id>`) and the **token**. Also shown once.

Send the key and the token to the person who will install, over a private channel. Never put them in e-mail threads with the client's whole team.

### Step 4. Configure in Studio
Studio ▸ Templates ▸ apply the starter template. Then adjust:
- fields, forms, prints (with the client's letterhead), number series, reports and roles;
- **Diff & publish**.

You can configure before the server exists. The package waits and is applied when the server first checks in.

### Step 5. Install on the server
Sign in to the server over SSH as a user with `sudo`, download the `nexus` tool, and run:

```bash
sudo ./nexus install \
  --license-key '<activation key>' \
  --domain erp.clientcompany.com \
  --email it@clientcompany.com \
  --company "Client Company Ltd." --company-code CCL \
  --registry-user 'instance-<id>' --registry-token '<token>'
```

The tool:
- checks the server and installs Docker if needed;
- activates the licence and downloads the signed images;
- creates random passwords for the database and services;
- gets the HTTPS certificate;
- starts everything and schedules nightly updates and backups.

At the end it prints the ERP address, the admin user name (`admin`) and **the admin password, once**.

Useful extra options:

| Option | Use |
|---|---|
| `--tenant-code` | Short tenant code (default `main`) |
| `--admin-user` | Admin user name (default `admin`) |
| `--version` | Install a specific release |
| `--pgbouncer` | Database connection pooling, for many users |
| `--project` | A second install on the same server, e.g. training |

### Step 6. Hand over to the client's administrator
1. Sign in with the admin password and change it. Set up MFA.
2. Work through the **setup checklist** on the home page:
   - company profile and logo;
   - users and roles;
   - SMS and e-mail providers (Admin ▸ Integrations; the client's own SMTP and SMS gateway accounts);
   - number series and settings.
3. Load the opening data with the import screens: projects, units, customers, opening balances.
4. Turn on **offsite backups** (§7).
5. Train the users. In-app help is at `/help` in English and Bangla; *Help for this screen* is in the account menu.

### Step 7. Go-live and first weeks
- Watch the instance on **Monitoring** every day for the first two weeks.
- Answer **Support** feedback.
- Collect change requests as a list. Each becomes a Studio change and a new package, **never a manual database edit**.

### Hosting on our cloud (SaaS)
The steps are the same, but we run the server: choose hosting *Our cloud* for the instance and install on our own VPS, one stack per client.

## 5. Changes after go-live

| Change | Where |
|---|---|
| New field, form layout, print, report, automation, role | Studio ▸ change ▸ Diff & publish. The client receives it within about an hour |
| More users, a new module or feature | Edit the subscription, then **Renew** or re-issue the licence. The server receives it at its next heartbeat |
| Contract ends | Let the licence expire, or revoke it. The ERP turns read-only, and the client keeps their data |
| Client moves to a new server | Back up the old server, restore on the new one, then *Allow re-activation* on the licence (§7) |

## 6. Releasing a new version

Developers build a release (developer guide §8). Your part:

1. **Releases ▸ Register:** version, channel and changelog, plus the image digests from the build summary.
2. Register it on the *Beta* channel first and update a **Staging** or **Training** instance to it (`nexus update --version x.y.z`).
3. **Publish** on *Stable*. Client servers update at 03:30 Dhaka time the next night, with a backup first and automatic rollback on failure.
4. Watch **Monitoring** the next morning: versions, and any *Update failed* alerts.
5. If a release is bad, **Yank** it so no more servers take it, and ask the developers for a fix release.

Users see the release notes in *What's new* after the update.

## 7. The client's server (`nexus` tool)

Run these on the server with `sudo`:

| Command | What it does |
|---|---|
| `nexus status` | Version, services, licence and the latest backup |
| `nexus doctor` | Checks the server, the ERP and the backups. Add `--verify-backup` to also test-restore the latest backup |
| `nexus update` | Update now (backup first, automatic rollback). `--version x.y.z` for a specific release |
| `nexus backup now` | Make a backup now |
| `nexus backup list` | List backups |
| `nexus backup restore <id>` | Restore a backup (asks for confirmation) |
| `nexus backup verify` | Check that a backup can be restored |
| `nexus backup schedule` | Change the backup time and retention |
| `nexus backup offsite setup` | Copy backups to S3-compatible storage (e.g. Cloudflare R2, Backblaze B2, Wasabi). Then use `offsite test` |
| `nexus backup help` | All backup commands |
| `nexus support-token` | Make a support bundle with **secrets removed** and print its code; send the code to our support team |
| `nexus uninstall` | Stop and remove the ERP. Data stays, unless you add `--purge` |

Notes:
- Backups are encrypted and run every night. **Offsite backup is strongly recommended**: without it, a disk failure loses everything.
- To turn off automatic updates, set `NEXUS_AUTO_UPDATE=false` in the server's `.env`.
- The install folder holds the server's `.env` with all generated passwords. Only the client's IT person and our support should have access to it.

## 8. Running the control plane in production

**Status:** the control plane runs from a build of this repository. Unlike the client runtime, it has **no ready-made install package or image yet**. Ask the developers to set it up. The target layout (`docs/10 §1`):

- **One VPS (or two) of our own:** Ubuntu, 2–4 vCPU, 4–8 GB RAM.
- **PostgreSQL 16:** database `nexus_control`; managed Postgres is also fine.
- **Valkey.**
- **control-api** (`pnpm --filter @nexus/control-api start`) and **control-web** (`start`), behind a reverse proxy with HTTPS, e.g. Caddy:
  - `cp.<our domain>`: the address client servers talk to, which is the `--control-plane` URL at install;
  - `control.<our domain>`: the owner panel.
- **The image registry** (`deploy/vendor/registry/`) on the same server, at `registry.<our domain>`.
- **Production settings** (in that server's `.env`):
  - `NODE_ENV=production`;
  - a new random `CP_AUTH_SECRET_KEY`;
  - `COOKIE_SECURE=true`, `TRUST_PROXY` set;
  - `CP_IP_ALLOWLIST` set to our office or VPN IPs;
  - `CP_SIGNING_DIR` on an encrypted disk;
  - `REGISTRY_TOKEN_KEY_FILE` set.
- **Nightly backups** of `nexus_control` and of the signing folder, kept offsite.

The `nexus` tool defaults to `https://cp.nexus-erp.com` and `registry.nexus-erp.com`. If our domain differs, pass `--control-plane` and `--registry` at install.

## 9. Accounts, secrets and keys

| What | Who holds it | Where | If lost |
|---|---|---|---|
| Owner panel accounts | Each staff member | Their password + authenticator app + recovery codes | Use a recovery code. If those are lost too, a developer must clear the MFA in the control database |
| **Licence, package and release signing keys** | Owner | Control-plane server (`CP_SIGNING_DIR`) + **two offline encrypted copies** | New keys must be built into a new release, and every client must update. Guard these most carefully |
| Registry token key | Owner | Control-plane server | Make a new one, restart the registry; existing pull tokens keep working |
| Image signing key (cosign) and integrity key | Owner + CI | GitHub secrets + an offline copy | New key pair and a new release |
| Publisher tokens | CI only | GitHub secret `REGISTRY_PUBLISHER_TOKEN` | Revoke on the Releases page, issue a new one |
| Client activation key | Installer, once | Not stored in readable form | Issue a new licence |
| Client registry pull token | Client server's `.env` | Shown once | Revoke it and create a new one |
| Client admin password | Client's administrator | Printed once at install | Another client admin resets it, or use the password-reset e-mail |
| Client SMTP / SMS accounts | Client | Entered in the ERP, stored encrypted | The client updates them in Admin ▸ Integrations |
| Client server `.env` (database passwords and so on) | Client IT + our support | The server's install folder | Do not edit by hand; the backups contain it |
| Development `.env` | Each developer | Their own machine only | Copy `.env.example` again |

Rules:
- Never send keys, tokens or passwords in group chats, tickets or e-mails to many people. Share them one-to-one, then delete the message.
- Never commit `.env` files or private keys. Only public keys live in the repository (`deploy/release-keys/`).
- When a staff member leaves, remove their access and revoke any tokens they created.

## 10. Daily, weekly and monthly checklist

| When | Check |
|---|---|
| Daily | Monitoring: any instance without a heartbeat, with a failed backup or low disk. Alerts: open items. Support: new feedback |
| Weekly | Instances more than 2 versions behind. Subscriptions ending in the next 30 days: renew them or contact the client |
| Monthly | Test a backup restore on one client (`nexus doctor --verify-backup`). Review the vendor accounts. Confirm the offline copies of the signing keys still exist |
| Each release | Test on staging; publish; check the next morning |

## 11. Problems and what to do

| Problem | What to do |
|---|---|
| Can't sign in to the owner panel on a new system | No owner exists yet. A developer runs `vendor:create-owner` |
| Lost authenticator phone | Sign in with a recovery code, then set up MFA again under Security |
| Install fails at the HTTPS certificate | DNS does not point at the server yet, or ports 80/443 are closed. Fix it and run the install again |
| Install fails to download images | Wrong or revoked registry token. Create a new one |
| "Licence already activated" when reinstalling or moving | Instance ▸ Licences ▸ *Allow re-activation*, then install again |
| Client's ERP is read-only | The licence expired or was revoked. Renew it; the server picks it up at the next heartbeat (or restart the agent) |
| Studio change not visible at the client | Check that the package status is *applied*. The agent checks hourly; if *rejected*, read the reason |
| Client says SMS or e-mail is not sent | Client admin: Admin ▸ Integrations ▸ test the provider; check the message log |
| Anything else on a client server | Ask the client to run `nexus doctor` and `nexus support-token`, and send us the code |
