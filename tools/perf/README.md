# Performance test (P9-09)

Checks the runtime against the NFRs in `docs/01-PRD.md §7`, using a demo dataset at
full scale and k6. Method and results: `docs/10-DEPLOYMENT-DEVOPS.md §9`.

Never point these scripts at a client's instance. The dataset bypasses the ledger triggers and
creates 300 users with known session tokens.

## 1. Throw-away stack

Use the runtime compose under its own project name and ports, with the tuning the installer
would write for the server size you want to test (`apps/installer/src/tuning.ts`):

```sh
mkdir perf && cp -r deploy/runtime/{compose.yaml,Caddyfile,postgres-init} perf/ && cd perf
cat > .env <<'EOF'
HTTP_PORT=18080
HTTPS_PORT=18443
SEED_ADMIN_PASSWORD=Perf-Admin-2026!
AUTH_SECRET_KEY=<32 random bytes, base64>
# 8 GB / 4 CPU server:
PG_SHARED_BUFFERS=2048MB
PG_EFFECTIVE_CACHE_SIZE=4915MB
PG_MAINTENANCE_WORK_MEM=409MB
PG_SHM_SIZE=819mb
API_REPLICAS=2
EOF
docker compose -p nxperf up -d --wait
```

For the PgBouncer run, also add `COMPOSE_PROFILES=pgbouncer`, `DB_HOST=pgbouncer` and
`DB_PORT=6432`.

## 2. Dataset (about 10 minutes, about 7 GB)

```sh
docker exec -i nxperf-postgres-1 psql -U nexus -d nexus < ../tools/perf/seed-perf.sql
```

The script creates 100k units in 200 projects, 100k parties, and 2.5M posted vouchers with 10M
ledger entries and 10M voucher lines, dated July 2023 to December 2026. It also creates four
fiscal years and 300 users, `perf001`…`perf300`, each with a session.

## 3. Load

```sh
docker run --rm -i --network nxperf_default -e BASE=http://proxy -e VUS=300 -e DURATION=5m \
  -v "$PWD/../tools/perf/k6:/k6:ro" \
  grafana/k6@sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e \
  run /k6/load.js
```

Each virtual user is one person: they open lists and records, save parties and run ledger
reports, with 1–4 s of think time between actions. The run fails if a threshold is missed:

| Kind   | Threshold                                                  |
| ------ | ---------------------------------------------------------- |
| list   | p95 < 1 s                                                  |
| get    | p95 < 1 s                                                  |
| save   | p95 < 500 ms                                               |
| report | p95 < 5 s (slower reports belong to the async report jobs) |
| errors | < 1 %                                                      |

## 4. Clean up

```sh
docker compose -p nxperf down -v
```
