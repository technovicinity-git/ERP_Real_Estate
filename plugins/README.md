# plugins/

Client-specific plugins (the remaining 10–20% that metadata cannot express) live here as
`plugins/<client>/<name>`, built against `packages/plugin-sdk`.

This folder is **not** part of the pnpm workspace on purpose: plugins are a separate,
private, signed build and are never shipped with the core runtime
(see `AGENTS.md §4` and `docs/03-CUSTOMIZATION-ENGINE.md §14`). V1 plugins are
server-side only.

Rule: if two clients need the same plugin, promote it to a core feature behind a feature flag.
