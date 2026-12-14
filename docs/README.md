# Project "Nexus ERP" — Documentation Index

> Working name: **Nexus ERP**. Rename freely; search-replace `nexus` / `Nexus` across the docs and repo.

A configurable, licensable ERP for the **real estate industry** (developers, land/plot sellers, apartment builders, property managers), sold to many companies, deployable on the **client's own VPS** or on **your cloud (SaaS)**.

Everything a client sees (modules, forms, fields, workflows, print templates, reports, numbering, menus, dashboards) is configured by **your team only**, from a central **Master ERP (Control Plane)**. Each client installation receives a **signed configuration package** and a **signed license**, so clients cannot enable features they have not paid for and cannot run the software without a valid license.

## How to use these docs with an AI agent

1. Create an empty git repo and copy the `docs/` folder, this `README.md` (as `docs/README.md`) and `AGENTS.md` into it.
2. Keep `AGENTS.md` at the repo root (also copy it as `CLAUDE.md` if you use Claude Code).
3. Give the agent one task at a time from `docs/12-BUILD-PLAN.md`, e.g.:
   > "Read AGENTS.md and docs/12-BUILD-PLAN.md. Implement task P1-03. Follow the acceptance criteria exactly. Write tests. Do not start other tasks."
4. Review, run tests, commit, then move to the next task. Never ask an agent to "build the ERP" in one go.
5. When a decision changes, **update the docs first**, then the code. The docs are the source of truth.

## Document map

| # | File | What it answers |
|---|------|-----------------|
| — | `AGENTS.md` | Rules every AI agent / developer must follow (put at repo root) |
| 01 | `01-PRD.md` | What we are building, for whom, scope of V1 |
| 02 | `02-ARCHITECTURE.md` | System components, monorepo layout, tenancy, data flow |
| 03 | `03-CUSTOMIZATION-ENGINE.md` | The metadata engine that delivers 80–90% customizability |
| 04 | `04-MASTER-CONTROL-PLANE.md` | The Master ERP: clients, modules, studio, packages, releases |
| 05 | `05-LICENSING-AND-CODE-PROTECTION.md` | License system, anti-piracy, build hardening, legal layer |
| 06 | `06-DATABASE-SCHEMA.md` | Core PostgreSQL schema and conventions |
| 07 | `07-API-SPEC.md` | REST conventions, generic + module endpoints, errors |
| 08 | `08-MODULES/*.md` | Functional spec per module (incl. Real Estate) |
| 09 | `09-SECURITY-RBAC.md` | Auth, roles, field/record permissions, audit |
| 10 | `10-DEPLOYMENT-DEVOPS.md` | Docker, VPS installer, updates, backups, CI/CD |
| 11 | `11-CODING-STANDARDS.md` | Conventions, testing, git workflow |
| 12 | `12-BUILD-PLAN.md` | Phased, agent-sized tasks with acceptance criteria |
| 13 | `13-GLOSSARY.md` | Terms used across the docs |
| 14 | `14-UI-UX-GUIDELINES.md` | Design system, screen patterns, UX rules, production feature checklist |
| — | `guides/developer-guide.md` | Developer setup and reference: first-time setup of both products, every .env variable, accounts and how each is created, signing keys, tests, releases, troubleshooting |
| — | `guides/owner-guide.md` | Owner and vendor staff: owner panel page by page, roles, delivering to a new client step by step, changes after go-live, releases, the client server tool, running the control plane, custody of accounts and keys, checklists |
| — | `guides/usability-testing.md` | Usability sessions before a pilot goes live: personas, scripted task cards, success and time targets (task success ≥ 90 %, receive payment < 30 s, create booking < 4 min), scoring, findings and results sheet |
| — | `guides/implementation-playbook.md` | How our team takes a client from contract to go-live (scoping, instance, Studio, data, training, UAT, go-live, hypercare). Client-facing user and admin guides are in the app (`apps/erp-web/content/help`) |

## Key decisions (summary)

| Topic | Decision |
|---|---|
| Language | TypeScript everywhere (strict) |
| Toolchain versions | Pinned in `11-CODING-STANDARDS.md §7` |
| Backend | Express 5 (Node 24 LTS) |
| Frontend | Next.js 16 (App Router, React 19), Tailwind CSS 4, shadcn/ui |
| Server state / API calls | TanStack Query v5, wrapped in custom hooks per resource |
| Client state | Zustand (UI, session, preferences — not server data) |
| Icons | Reusable SVG icon components (`packages/icons`, SVGR-generated) |
| UI components | Shared reusable component library (`packages/ui`) |
| Database | PostgreSQL 16, Drizzle ORM + raw SQL where needed |
| Queue/cache | Valkey 8 (Redis-compatible, BSD licence) + BullMQ |
| Monorepo | pnpm workspaces + Turborepo |
| Deployment | Docker Compose (client VPS) / Kubernetes or Compose (SaaS) |
| Tenancy | V1: exactly one tenant per instance (VPS, and SaaS = one stack per client); `tenant_id` + RLS kept as defense in depth; shared multi-tenant cluster is post-V1 |
| Multi-company | Yes, with consolidated reporting |
| Languages | English + Bangla (i18n-ready for more) |
| Currency | Multi-currency, base currency BDT by default |
| Customization | Only vendor team, via Master ERP Studio → signed config package |
| Custom code | Plugin system; core is identical for every client |
| Feature selection | Vendor selects/deselects modules → features → sub-features → items per client in Master ERP; deselected = fully absent (no tables, menus, permissions, APIs); locked by signed license |
| Delivery models | Developer sales (`real_estate`) and group-based housing (`group_housing`: buyer Groups, joint account, committees, lottery, member portal) — licensed separately or together |
| RBAC | Fully controlled by client admin: roles, permission matrix, data scope, amount limits, field-level access, approval rights, per-company roles, overrides, delegation, SoD rules |
| Licensing | Yearly subscription; modules + user count; Ed25519-signed license; online check-in |
| UI/UX | Design system + fixed screen patterns + per-screen production checklist (doc 14); WCAG 2.2 AA; usability-tested before go-live |
| Payments | SSLCommerz first; gateway adapter interface for later ones |
| Mobile | Not in scope (responsive web only) |
| Compliance | Bangladesh pack (VAT/Mushak, TDS/VDS, BD payroll tax) as a separate module |
