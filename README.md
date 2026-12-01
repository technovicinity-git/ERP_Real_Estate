# Nexus ERP

Metadata-driven, licensable ERP for real estate companies. Monorepo with the vendor
**Control Plane** and the client **ERP Runtime**.

- Rules for every contributor and AI agent: [`AGENTS.md`](AGENTS.md) (same as `CLAUDE.md`)
- Specifications (source of truth): [`docs/`](docs/README.md)
- Task list: [`docs/12-BUILD-PLAN.md`](docs/12-BUILD-PLAN.md)

## Prerequisites

| Tool | Version                                                |
| ---- | ------------------------------------------------------ |
| Node | 24.23.0 (see `.nvmrc`; e.g. `nvm install 24.23.0`)     |
| pnpm | 12.25.1 (`corepack enable` or `npm i -g pnpm@12.25.1`) |

All pinned versions: [`docs/11-CODING-STANDARDS.md §7`](docs/11-CODING-STANDARDS.md).

## Commands

```sh
pnpm install          # install all workspace dependencies
pnpm build            # build every package (Turborepo, cached)
pnpm lint             # ESLint across the workspace
pnpm typecheck        # tsc --noEmit across the workspace
pnpm test             # Vitest in every package + workspace contract tests
pnpm format           # Prettier write (format:check in CI)
pnpm clean            # remove build output
```

Before every commit: `pnpm lint && pnpm typecheck && pnpm test`.

## Layout

`apps/` deployable apps · `packages/` shared platform libraries · `modules/` business
modules · `plugins/` client plugins (separate private build, not in the workspace).
Details: `AGENTS.md §4` and `docs/11-CODING-STANDARDS.md §2.1`.
