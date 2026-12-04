# AGENTS.md

A DSH plugin that adds per-tool authorization review for the Auto permission preset, powered by the Fireworks System One decisions API (Muse Glimmer recipe). The full product contract, backends, and configuration live in [README.md](README.md); this file carries only standing orders. Repo-wide conventions are in the root [AGENTS.md](../../AGENTS.md).

## Layout

- [index.js](index.js) — host half, hand-written (no build step, no dependencies): the reviewer call and the fail-closed decision mapping.
- [client.js](client.js) — client half, hand-written ESM wrapped in the module-loader factory: review UI for the settings page.
- [locale/en.json](locale/en.json), [locale/zh.json](locale/zh.json) — user-facing strings; don't hardcode strings in the client.

## Standing orders

- **This is a fork of `@deepseek-ai/dsh-experimental-auto-review`.** The shipped session snapshot, fixed review policy, strict risk/decision protocol, and preset lifecycle are kept intact; only the reviewer call is replaced. Don't "simplify" the protocol when touching this code.
- **The decision mapping is calibrated and fail-closed**: allow only when `P(allow) ≥ confidenceThreshold` **and** argmax risk is `low`; anything else denies, and a low argmax with low confidence reports an ambiguous `medium` denial with the scored probabilities as the reason. Preserve this mapping exactly.
- Backend API keys (`JEVMODEL_API_KEY`, `AI_GATEWAY_API_KEY`, `TYPESAFE_API_KEY`, `OPENROUTER_API_KEY`, `FIREWORKS_API_KEY`) come from the environment and must never be logged, returned from a route, or appear in `client.js`.
- Never call a live backend from tests; there is no test suite yet — new work adds plain `node:assert` scripts under `test/` with stubbed fetch, wired into `package.json` per the repo standard.
- Keep `client.js`'s top-level imports limited to `react` and `react/jsx-runtime`.
