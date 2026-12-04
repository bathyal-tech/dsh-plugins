# AGENTS.md

A monorepo of independent DeepSeek Harness (DSH) plugins. Each directory under `plugins/` is its own npm package, installed separately into a dsh profile via `dsh plugin --profile <name> add "link:$PWD/plugins/<pkg>"`. There is no root `package.json` and no shared `node_modules`; run npm commands from inside the plugin directory you are changing.

## Plugins

| Plugin | Purpose | Notes |
| --- | --- | --- |
| [dsh-diffs](plugins/dsh-diffs) | Side-by-side diffs in the changes-review panel | Builds `lib/` with esbuild (`npm run build`) |
| [dsh-fireworks-auto-review](plugins/dsh-fireworks-auto-review) | Per-tool authorization review for the Auto permission preset | Hand-written host/client files, no build step |
| [dsh-fireworks-nexus-provider](plugins/dsh-fireworks-nexus-provider) | Fireworks Nexus plan/usage dashboard | Has its own [AGENTS.md](plugins/dsh-fireworks-nexus-provider/AGENTS.md) and market-index release script |
| [dsh-warp-dev-subscription](plugins/dsh-warp-dev-subscription) | Warp subscription usage + optional Oz provider | Has its own [AGENTS.md](plugins/dsh-warp-dev-subscription/AGENTS.md) |
| [dsh-worktree-panel](plugins/dsh-worktree-panel) | Git worktree management in the desktop sidebar | Has CI and release GitHub workflows |

A plugin's README carries the product contract, settings, and screenshots; a nested `AGENTS.md`, when present, carries that plugin's standing orders and takes precedence for work inside it.

## Shared plugin anatomy

Nearly every plugin follows the same two-half shape. Use it for new code and new plugins:

- `lib/index.js` (or `index.js`) — host half: a cordis plugin using Node builtins only, zero runtime dependencies. Serves `GET /api/<plugin-name>/*` routes. Exports pure helpers through a `__testing` object for tests.
- `lib/client.js` (or `client.js`) — client half: browser ESM loaded by `window.__ModuleLoader__`. Renders into UI slots (settings section, sidebar, composer dock). Top-level imports are limited to `react`, `react/jsx-runtime`, and the `@deepseek-ai/dsh-client-*` modules listed under `dsh.client.inject` in `package.json`.
- `cordis.patch.yml` — the bundle row that mounts the plugin.
- `locale/*.json` — user-facing strings; don't hardcode them in the client.
- `test/` — plain `node:assert/strict` scripts, no test framework, wired into the `test` script in `package.json`.
- `scripts/` — build/release/inspection helpers, plain `.mjs`, node-only.

## Commands

From the plugin directory:

```sh
npm ci            # only plugins with a lockfile
npm test          # before finishing any change
npm run build     # only plugins that have a build step
```

Requires Node 22+ (`engines` is `^22.19.0 || >=24.0.0`).

## Standing orders

- **Run the touched plugin's `npm test` before finishing any change.** Add new test files to the `test` script in that plugin's `package.json`. Prefer regression tests alongside fixes; keep them hermetic.
- **Never call a live third-party gateway from tests.** Exercise host code through `__testing` exports with an injected `fetch`; stub every network call. Live probes go in dedicated `scripts/*-live.mjs` helpers run manually, and what they teach belongs in `docs/research-*.md`.
- **Credentials never leave the host process.** Keychain keys, bearer tokens, and OAuth material are never logged, never returned from an API route, and never appear in the client bundle. `test/client-smoke.mjs` in most plugins asserts the bundle matches no `Bearer|keychain|find-generic-password` — keep it green, and sanitize gateway errors before they reach the client.
- **Preserve failure isolation.** Multi-part reads (plan, usage, identity, …) resolve each part to data or an `error` field so one failing source never removes the others.
- **Comments explain the non-obvious** (why a poll instead of a stream, why an exact selection set), not what the code literally does.
- **When a third-party API's semantics change, update the plugin's `docs/research-*.md` in the same change** — those files are the API source of truth.
- **Keep the root README table current**: add a row when adding a plugin, and give the new plugin the same shape as the others (README, `test/` wired to `npm test`, host/client halves, tests hermetic).

## Release

The target standard, already implemented for `dsh-worktree-panel` and the nexus market index:

- A release is an annotated git tag `<plugin-name>-v<MAJOR.MINOR.PATCH>`, and the tag's commit contains the matching `version` bump in that plugin's `package.json`.
- CI runs build + tests on push/PR, scoped to `plugins/<name>/**` paths; the release workflow verifies tag ↔ `package.json` version, builds, tests, `npm pack`s, and creates a GitHub release using the annotated tag message as notes.
- Release scripts never push; `git push --follow-tags` publishes.

Until every plugin is on this standard, check the plugin's own `AGENTS.md`/`scripts/` for its current release flow (e.g. the nexus panel's market-index script) rather than assuming.
