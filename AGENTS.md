# AGENTS.md

A monorepo of independent DeepSeek Harness (DSH) plugins. Each directory under `plugins/` is its own npm package, installed separately into a dsh profile via `dsh plugin --profile <name> add "link:$PWD/plugins/<pkg>"`. There is no root `package.json` and no shared `node_modules`; run npm commands from inside the plugin directory you are changing. Repo-wide release tooling lives in [tools/](tools) (its own package; `npm ci` there once).

## Plugins

| Plugin | Purpose | Notes |
| --- | --- | --- |
| [dsh-diffs](plugins/dsh-diffs) | Side-by-side diffs in the changes-review panel | Builds `lib/client.js` with esbuild (`npm run build`); the bundle is committed |
| [dsh-fireworks-auto-review](plugins/dsh-fireworks-auto-review) | Per-tool authorization review for the Auto permission preset | Hand-written host/client files, no build step. **Release hold** until the `@local/` name is replaced |
| [dsh-fireworks-nexus-provider](plugins/dsh-fireworks-nexus-provider) | Fireworks Nexus plan/usage dashboard | Has its own [AGENTS.md](plugins/dsh-fireworks-nexus-provider/AGENTS.md) |
| [dsh-warp-dev-subscription](plugins/dsh-warp-dev-subscription) | Warp subscription usage + optional Oz provider | Has its own [AGENTS.md](plugins/dsh-warp-dev-subscription/AGENTS.md) |
| [dsh-worktree-panel](plugins/dsh-worktree-panel) | Read-only worktree tree + current-worktree indicator in the sidebar (management is the built-in worktree plugin's) | Builds `lib/client.js` from a pinned upstream; targets DSH 0.4 |

A plugin's README carries the product contract, settings, and screenshots; a nested `AGENTS.md`, when present, carries that plugin's standing orders and takes precedence for work inside it.

## Shared plugin anatomy

Nearly every plugin follows the same two-half shape. Use it for new code and new plugins:

- `lib/index.js` (or `index.js`) — host half: a cordis plugin using Node builtins only, zero runtime dependencies. Serves `GET /api/<plugin-name>/*` routes. Exports pure helpers through a `__testing` object for tests.
- `lib/client.js` (or `client.js`) — client half: browser ESM loaded by `window.__ModuleLoader__`. Renders into UI slots (settings section, sidebar, composer dock). Top-level imports are limited to `react`, `react/jsx-runtime`, and the `@deepseek-ai/dsh-client-*` modules listed under `dsh.client.inject` in `package.json`.
- `cordis.patch.yml` — the bundle row that mounts the plugin.
- `locale/*.json` — user-facing strings; don't hardcode them in the client.
- `package.json` — must pass `node tools/check.mjs --static` (see [Release](#release)).
- `LICENSE`, `icon.svg`, and `locale/en.json` with `meta.title`/`meta.description` — the Plugins page and market index read them.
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

## Local dev overrides

The personal `desktop` profile normally installs every released plugin from the GitHub distribution — the commit [index.json](index.json) pins for its latest release. [tools/dev.mjs](tools/dev.mjs) switches one plugin to a development version and back:

```sh
node tools/dev.mjs status                      # per-plugin source, installed version, enabled state
node tools/dev.mjs use dsh-diffs               # origin/main, pinned to its current commit
node tools/dev.mjs use dsh-diffs feat/foo      # any branch, tag or commit on origin
node tools/dev.mjs use dsh-diffs local         # link this checkout's working tree
node tools/dev.mjs use dsh-diffs local /path/to/worktree
node tools/dev.mjs release dsh-diffs           # back to the latest release pin
node tools/dev.mjs release --all               # every released plugin back to the distribution
```

- **Branch overrides are commit pins**: `use <plugin> <ref>` resolves the ref on `origin` and installs `git+https://github.com/bathyal-tech/dsh-plugins.git#<commit>&path:/plugins/<dir>`. Re-run it after the branch moves to pick up the new head. A branch that exists only locally links its worktree when one is checked out; otherwise push it or use `local <path>`.
- **`local` links a working tree**, including uncommitted changes — the checkout you run the tool from, or the path you pass (a plugin directory or a checkout/worktree root).
- **Installation goes through the Desktop CLI** (`dsh plugin --profile <name> add`), which runs the bundled pnpm under the profile's own write lock. The tool never edits `cordis.patch.yml` and never changes the enabled/disabled selection; `status` shows that state.
- **Restart DSH after switching** — a package replaced outside Plugin Manager loads on the next start.
- Branch labels live in `<profile>/.dsh-plugins-dev.json`; the profile's dependency specs remain the source of truth. Held or otherwise unreleased plugins have no distribution target and stay local.

## Release

One workflow for every plugin. Users install from the git-based market index: in DSH, **Plugins → Discover → Add index source** → `https://github.com/bathyal-tech/dsh-plugins`, which reads [index.json](index.json) from `main`. Nothing is published to npm.

- **A release is an annotated tag `<package-name>@X.Y.Z`** (the format DSH's market generator recognizes) on a commit whose `plugins/*/package.json` with that name declares `X.Y.Z`. The tag message is the release notes.
- **[tools/check.mjs](tools/check.mjs) is the gate**, identical locally, in CI, and at release: static conformance rules ([tools/lib/conformance.mjs](tools/lib/conformance.mjs): public name, `repository`/`homepage`/`author`/`license`, `engines.dsh` accepting the DSH baseline and no `@deepseek-ai/dsh*` peers, icon/locale/`./package.json` exports, `test` script, no install scripts), every export committed to git (DSH installs the tagged commit, not a tarball), `npm ci`, `npm run build` must leave the tree clean (committed builds are reproducible), `npm test`, and `npm pack --dry-run` file-list rules (everything DSH loads is shipped; no `src/`, `test/`, `scripts/`, `AGENTS.md`).
- **[index.json](index.json) is generated, never hand-edited**: [tools/market.mjs](tools/market.mjs) rebuilds it from the tags (metadata from each plugin's newest tag, versions pinned to tag commits, `engines.dsh` copied from each tagged `package.json`) and validates it with DSH's own `@deepseek-ai/dsh-plugin-market-index`. CI fails when it is stale.
- **`"dshPlugins": { "hold": "<reason>" }`** in a plugin's `package.json` keeps it in CI but makes the release tooling refuse it (and relaxes the name/engines rules while it is held). Remove the hold once the reason is fixed.
- **Release scripts never push**; `git push --follow-tags origin main` publishes. The tag push runs [.github/workflows/release.yml](.github/workflows/release.yml): verify the tag, re-run the check, pack, and create a GitHub release with the tarball and tag notes.
- **Never move or delete a pushed release tag** — the index pins its commit.

To release (from the repo root, clean tree, on `main`):

```sh
(cd tools && npm ci)                                     # once
node tools/check.mjs <plugin>                           # optional preview of the gate
node tools/release.mjs <plugin> minor -m "What changed and why" --dry-run
node tools/release.mjs <plugin> minor -m "What changed and why"
git push --follow-tags origin main
```

`release.mjs` takes `patch|minor|major|X.Y.Z` (or nothing, to tag the version already in `package.json`), commits the bump as `<name>: release X.Y.Z`, tags it, then commits the regenerated index as `market index: <name>@X.Y.Z`. To raise the DSH baseline, change `DSH_BASELINE` in [tools/lib/repo.mjs](tools/lib/repo.mjs) and every plugin's `engines.dsh` together.
