# AGENTS.md

A client-only DSH plugin that takes over the changes-review right-panel tab with @pierre/diffs. The product contract and install steps live in [README.md](README.md); this file carries only standing orders. Repo-wide conventions are in the root [AGENTS.md](../../AGENTS.md).

## Layout

- [src/client/index.jsx](src/client/index.jsx) — the only source of truth for the client; `src/client/` also holds the components and styles.
- [lib/client.js](lib/client.js) — the committed esbuild bundle (CJS wrapped in the `window.__ModuleLoader__.load` factory). [lib/index.js](lib/index.js) is an empty host-half stub: the review tab reads the Host's own authenticated routes (`/api/changes.summary`, `/api/changes.diff`), so this plugin serves no routes of its own.
- [scripts/build.mjs](scripts/build.mjs) — bundles `src/client/index.jsx` with esbuild: `@pierre/diffs` and `@pierre/trees` are bundled in; `react` and `react/jsx-runtime` stay external and resolve from the page module table.

## Standing orders

- **Edit `src/`, never `lib/`.** After any source change run `npm run build` and commit the regenerated `lib/client.js` together with the source change — `lib/` is what the profile links against.
- `npm run watch` rebuilds on change for local development.
- `npm test` runs after `npm run build` (it smoke-tests the built `lib/client.js`). UI changes still need a check in a real profile's review panel.
- CI rebuilds and fails if `lib/client.js` differs from the commit: keep `package-lock.json` committed so the esbuild output is reproducible.
- Keep the client's top-level imports limited to what the bundler provides (`react`, `react/jsx-runtime`, `@pierre/*`); this plugin handles no secrets and must stay that way.
- Light/dark theming follows the `data-ds-dark-theme` body attribute and the app's code font size — preserve this when touching styles.
