# syntax=docker/dockerfile:1.7
# Release images of the client runtime (docs/05 §2, 10 §3; P9-01, P9-04). One file, one target
# per image: erp-api, erp-worker, agent (bytecode only, no JavaScript source), erp-web (Next.js
# standalone), pgbouncer (optional pooler). Build from the repository root:
#   docker build -f deploy/images/Dockerfile --target erp-api -t nexus/erp-api:<version> .
# Never built on client machines; CI builds, signs (cosign) and pushes them (release workflow).
# Multi-platform (P9-08): linux/amd64 and linux/arm64 (e.g. Oracle Cloud's free Ampere servers):
#   docker buildx build --platform linux/arm64 -f deploy/images/Dockerfile --target erp-api .
# The JavaScript is built once on the build machine's CPU (`--platform=$BUILDPLATFORM`); native
# packages, bytecode, Chromium and the installer's executable are made for the target CPU.

# Base images pinned by digest. Bytecode runs only on the exact Node that compiled it, so the
# distroless images compile on their own debug variant — keep both digests of the same release.
ARG BUILD_IMAGE=node:24.24.0-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7
ARG DISTROLESS=gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe
ARG DISTROLESS_DEBUG=gcr.io/distroless/nodejs24-debian13:debug-nonroot@sha256:98ed3909440ac9143887fd94baf3188961e110a87a287e70c4036d2b346c4571
# Plain Debian for the PgBouncer image (P9-09).
ARG DEBIAN_IMAGE=debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

# ---------------------------------------------------------------- build: install, build, bundle
FROM --platform=$BUILDPLATFORM ${BUILD_IMAGE} AS build
ENV CI=1 PNPM_HOME=/pnpm NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm exec turbo run build --filter=@nexus/erp-api... --filter=@nexus/erp-worker... \
      --filter=@nexus/agent... --filter=@nexus/erp-web... --filter=@nexus/release-tools
# One minified CommonJS bundle per entry, our code obfuscated (licensing: high profile), with the
# vendor's public keys from deploy/release-keys compiled in. CI passes RELEASE=1: a release
# without its license and image signing keys fails here. Local builds may have none (dev mode).
ARG RELEASE=0
RUN node packages/release-tools/dist/cli.js bundle erp-api erp-worker agent --out /release \
      --keys-dir deploy/release-keys $( [ "$RELEASE" = 1 ] && echo --require-keys )
RUN cp packages/release-tools/scripts/compile-bytecode.cjs \
      packages/release-tools/scripts/integrity-manifest.cjs /release/

# ---------------------------------------------------------------- packages for the target CPU
# The packages each bundle loads (native argon2, the Playwright driver, the bytecode loader),
# installed for the target platform at the workspace's exact versions; erp-web's sharp swapped
# for the target CPU's build.
FROM build AS natives
ARG TARGETARCH
RUN cpu=$( [ "$TARGETARCH" = arm64 ] && echo arm64 || echo x64 ) \
 && for app in erp-api erp-worker agent; do \
      (cd /release/$app && npm install --omit=dev --no-audit --no-fund --ignore-scripts \
        --os=linux --cpu=$cpu --libc=glibc) || exit 1; \
    done \
 && mkdir -p /web && cp -a apps/erp-web/.next/standalone/. /web/ \
 && node packages/release-tools/scripts/retarget-natives.cjs /web/node_modules "$TARGETARCH"

# ---------------------------------------------------------------- bytecode for the distroless apps
FROM ${DISTROLESS_DEBUG} AS bytecode
COPY --from=natives --chown=nonroot:nonroot /release/erp-api /release/erp-api
COPY --from=natives --chown=nonroot:nonroot /release/agent /release/agent
COPY --from=natives /release/compile-bytecode.cjs /release/integrity-manifest.cjs /release/
RUN ["/nodejs/bin/node", "/release/compile-bytecode.cjs", "/release/erp-api", "/release/agent"]
# The signed file manifest (docs/05 §6, P9-02), after the last change to the files. The key is a
# BuildKit secret (never in a layer); RELEASE=1 refuses to build without it.
ARG RELEASE=0
RUN --mount=type=secret,id=integrity_key,required=false \
    ["/busybox/sh", "-c", "/nodejs/bin/node /release/integrity-manifest.cjs /release/erp-api /release/agent --key /run/secrets/integrity_key $([ \"$RELEASE\" = 1 ] && echo --require-key)"]

# ---------------------------------------------------------------- the worker (Chromium for PDFs)
FROM ${BUILD_IMAGE} AS worker-base
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=natives /release/erp-worker /app
COPY --from=natives /release/compile-bytecode.cjs /release/integrity-manifest.cjs /tmp/
# Chromium and its system libraries for the exact driver version the worker ships, then the
# security pass (P9-08): every Debian update applied, the X server Playwright adds for headed
# runs removed (the worker is headless only), and npm/corepack removed — the worker never
# installs packages and npm's bundled tar is a scanner finding of its own.
RUN cd /app && node node_modules/playwright-core/cli.js install --with-deps chromium \
    && apt-get update && apt-get upgrade -y --no-install-recommends \
    && apt-get purge -y xvfb xserver-common xauth \
    && node /tmp/compile-bytecode.cjs /app && rm /tmp/compile-bytecode.cjs \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
       /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    && rm -rf /var/lib/apt/lists/* /root/.npm
ARG RELEASE=0
RUN --mount=type=secret,id=integrity_key,required=false \
    node /tmp/integrity-manifest.cjs /app --key /run/secrets/integrity_key \
      $([ "$RELEASE" = 1 ] && echo --require-key) && rm /tmp/integrity-manifest.cjs

# ---------------------------------------------------------------- the release check (AC P9-01)
FROM build AS check
COPY --from=bytecode /release/erp-api /checked/erp-api
COPY --from=bytecode /release/agent /checked/agent
COPY --from=worker-base /app /checked/erp-worker
RUN for app in erp-api agent erp-worker; do \
      node packages/release-tools/dist/cli.js check /checked/$app --bytecode --integrity || exit 1; \
    done

# ---------------------------------------------------------------- the `nexus` server tool (P9-05)
# One obfuscated CommonJS file with the release keys compiled in, made into a Linux single
# executable (Node SEA) with the target platform's Node. Export it with
#   docker buildx build --platform linux/amd64 -f deploy/images/Dockerfile --target installer \
#     --output type=local,dest=out .
FROM build AS installer-bundle
ARG RELEASE=0
RUN pnpm exec turbo run build --filter=@nexus/installer... \
 && node packages/release-tools/dist/cli.js bundle installer --out /release \
      --keys-dir deploy/release-keys $( [ "$RELEASE" = 1 ] && echo --require-keys ) \
 && node packages/release-tools/dist/cli.js check /release/installer

FROM ${BUILD_IMAGE} AS installer-build
COPY --from=installer-bundle /release/installer /release/installer
WORKDIR /sea
# postject (Node.js project, MIT) injects the blob; build-time only, version pinned.
RUN printf '{"main":"/release/installer/nexus.js","output":"nexus.blob","disableExperimentalSEAWarning":true,"useCodeCache":true}' > sea.json \
 && node --experimental-sea-config sea.json \
 && cp "$(command -v node)" nexus \
 && npx --yes postject@1.0.0-alpha.6 nexus NODE_SEA_BLOB nexus.blob \
      --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2 \
 && ./nexus version

FROM scratch AS installer
COPY --from=installer-build /sea/nexus /nexus

# ---------------------------------------------------------------- erp-api (distroless, bytecode)
FROM ${DISTROLESS} AS erp-api
WORKDIR /app
COPY --from=check --chown=nonroot:nonroot /checked/erp-api /app
ENV NODE_ENV=production ERP_API_PORT=4000
USER nonroot
EXPOSE 4000
CMD ["server.js"]

# ---------------------------------------------------------------- agent (distroless, bytecode)
FROM ${DISTROLESS} AS agent
WORKDIR /app
COPY --from=check --chown=nonroot:nonroot /checked/agent /app
ENV NODE_ENV=production
USER nonroot
CMD ["agent.js", "run"]

# ---------------------------------------------------------------- erp-worker (slim + Chromium)
FROM worker-base AS erp-worker
COPY --from=check --chown=node:node /checked/erp-worker /app
WORKDIR /app
ENV NODE_ENV=production
USER node
CMD ["node", "worker.js"]

# ---------------------------------------------------------------- erp-web (Next.js standalone)
FROM ${DISTROLESS} AS erp-web
WORKDIR /app
COPY --from=natives --chown=nonroot:nonroot /web /app
COPY --from=build --chown=nonroot:nonroot /src/apps/erp-web/.next/static /app/apps/erp-web/.next/static
COPY --from=build --chown=nonroot:nonroot /src/apps/erp-web/public /app/apps/erp-web/public
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
USER nonroot
EXPOSE 3000
CMD ["apps/erp-web/server.js"]

# ---------------------------------------------------------------- pgbouncer (optional pooler, P9-09)
# Debian's package with every update applied, built and scanned with each release like the app
# images (third-party PgBouncer images lag behind on security updates). Runs as `postgres`.
FROM ${DEBIAN_IMAGE} AS pgbouncer
RUN apt-get update && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends pgbouncer \
 && rm -rf /var/lib/apt/lists/*
COPY --chmod=0755 deploy/images/pgbouncer-entrypoint.sh /usr/local/bin/nexus-pgbouncer
USER postgres
EXPOSE 6432
ENTRYPOINT ["/usr/local/bin/nexus-pgbouncer"]
